import { Cartesian3, Cartographic, EllipsoidGeodesic } from "cesium";
import { DEFENSE_RINGS, validateKeyUnit } from "../../utils/keyUnit.js";
import type { AirlineRecord } from "../system-management/airline-management/types.js";
import type { KeyUnitRecord } from "../system-management/key-unit-management/types.js";

/** 相邻两个航点间的飞行计划，时间从整条航线起飞时算起。 */
export interface FlightSegment {
  /** 该段起点在计划线 path 中的下标，包含之前长航段的加密采样点。 */
  pathStart: number;
  /** 该段终点在 path 中的下标，也是下一段的起点下标。 */
  pathEnd: number;
  /** 该段的三维长度，单位为米。 */
  length: number;
  /** 离开前一个航点的模拟秒数。 */
  startSeconds: number;
  /** 到达后一个航点的模拟秒数。 */
  endSeconds: number;
  /** 水平测地线，竖直升降时为 null。 */
  line: EllipsoidGeodesic | null;
  /** 进入这一段时的航向，正北为零，顺时针为正，单位为弧度。 */
  heading: number;
}

/** 航线详情通过检查后，地图与右侧摘要共用这一次计算的结果。 */
export interface AirlinePreview {
  /** 服务端保存的原始航线，length 只统计水平长度。 */
  record: AirlineRecord;
  /** 按航点顺序排列的三维坐标，用于放置序号。 */
  points: Cartesian3[];
  /** 计划线坐标，长航段增加中间点以贴合椭球曲率。 */
  path: Cartesian3[];
  /** 按飞行顺序排列的航段，比航点少一个。 */
  segments: FlightSegment[];
  /** 包含升降的航程，单位为米。 */
  distance: number;
  /** 按航线速度预计的飞行时间，单位为秒。 */
  seconds: number;
}

// 沿用重点单位管理页的几何保护范围，只影响地图预览。
const previewLimit = 10_000_000;

export function checkUnit(unit: KeyUnitRecord) {
  const error = validateKeyUnit(unit);
  if (error) throw new Error(error);
  for (const { type, label } of DEFENSE_RINGS) {
    const ring = unit.rings[type];
    if (ring.radius > previewLimit || ring.maxHeight > previewLimit)
      throw new Error(`${label}半径或高度超出地图预览范围`);
  }
}

/** 把几何计算放在加载详情之后、更新地图之前，出错时只影响当前选择。 */
export function prepareAirline(record: AirlineRecord): AirlinePreview {
  const { speed, waypoints } = record;
  if (!Number.isFinite(speed) || speed <= 0)
    throw new Error("航线速度必须大于 0");
  if (!Number.isFinite(record.length) || record.length < 0)
    throw new Error("水平长度无效");
  if (
    !Array.isArray(waypoints) ||
    waypoints.length < 2 ||
    waypoints.length > 1000 ||
    record.waypointCount !== waypoints.length
  )
    throw new Error("航点数量无效");
  const points: Cartesian3[] = [];
  const path: Cartesian3[] = [];
  const segments: FlightSegment[] = [];
  let distance = 0;
  for (const [index, point] of waypoints.entries()) {
    const { longitude, latitude, altitude } = point;
    if (
      !Number.isFinite(longitude) ||
      Math.abs(longitude) > 180 ||
      !Number.isFinite(latitude) ||
      Math.abs(latitude) > 90 ||
      !Number.isFinite(altitude) ||
      altitude < 0 ||
      altitude > previewLimit ||
      point.order !== index + 1
    )
      throw new Error(`第 ${index + 1} 个航点的序号、坐标或高度无效`);

    const position = Cartesian3.fromDegrees(longitude, latitude, altitude);
    points.push(position);
    if (index > 0) {
      const pathStart = path.length - 1;
      const previous = waypoints[index - 1];
      const climb = altitude - previous.altitude;
      let horizontal = 0;
      let line: EllipsoidGeodesic | null = null;
      // 竖直升降没有水平方向，直接连接两个高度，不能用贴地线代替。
      if (previous.longitude !== longitude || previous.latitude !== latitude) {
        try {
          const start = Cartographic.fromDegrees(
            previous.longitude,
            previous.latitude,
          );
          const end = Cartographic.fromDegrees(longitude, latitude);
          // 接近对跖点时测地线迭代可能不收敛，生产构建也要提前拦截。
          if (
            Cartesian3.angleBetween(
              Cartesian3.fromRadians(start.longitude, start.latitude),
              Cartesian3.fromRadians(end.longitude, end.latitude),
            ) >=
            Math.PI - 0.0125
          )
            throw new Error();
          line = new EllipsoidGeodesic(start, end);
          horizontal = line.surfaceDistance;
          if (
            !Number.isFinite(horizontal) ||
            !Number.isFinite(line.startHeading) ||
            !Number.isFinite(line.endHeading)
          )
            throw new Error();
        } catch {
          throw new Error(`第 ${index} 段航线无法计算水平距离`);
        }
        // 使用直线连接采样点，避免 Cesium 再次插值时合并同经纬度的竖直段。
        // 限制极长航段的显示采样数量，防止 1000 个航点生成数百万个坐标。
        const parts = Math.min(128, Math.ceil(horizontal / 1000));
        for (let part = 1; part < parts; part++) {
          const fraction = part / parts;
          const sample = line.interpolateUsingFraction(fraction);
          path.push(
            Cartesian3.fromRadians(
              sample.longitude,
              sample.latitude,
              previous.altitude + climb * fraction,
            ),
          );
        }
        if (horizontal === 0) line = null;
      }
      const length = Math.hypot(horizontal, climb);
      if (length === 0) throw new Error(`第 ${index} 段航线的两个航点重合`);
      const startSeconds = distance / speed;
      distance += length;
      const endSeconds = distance / speed;
      if (!Number.isFinite(endSeconds) || endSeconds <= startSeconds)
        throw new Error(`第 ${index} 段航线的预计用时无效`);
      segments.push({
        pathStart,
        pathEnd: path.length,
        length,
        line,
        startSeconds,
        endSeconds,
        heading: 0,
      });
    }
    path.push(position);
  }
  const seconds = distance / speed;
  if (!Number.isFinite(seconds) || seconds <= 0)
    throw new Error("预计用时无效");
  // 开头连续升降时先朝向后续第一段水平运动的方向。全程竖直则朝北。
  let heading =
    segments.find((segment) => segment.line)?.line?.startHeading ?? 0;
  for (const segment of segments) {
    segment.heading = segment.line?.startHeading ?? heading;
    // 中途升降沿用上一段到达航点的方向。
    heading = segment.line?.endHeading ?? heading;
  }
  return { record, points, path, segments, distance, seconds };
}

/** 同一时刻的三维位置及读数。画面和面板从这里取值。 */
export interface FlightPosition {
  /** 模拟开始后的秒数，限制在起点和终点之间。 */
  seconds: number;
  /** 当前航段序号，从 1 开始。 */
  segment: number;
  /** WGS84 地心地固坐标，单位为米。 */
  position: Cartesian3;
  /** 相对椭球面的高度，单位为米。 */
  altitude: number;
  /** 机头方向，正北为零，顺时针为正，单位为弧度。 */
  heading: number;
}

/** 在无人机位置把航线分成两段，避免两种颜色在相同深度互相遮挡。 */
export function splitFlightPath(plan: AirlinePreview, frame: FlightPosition) {
  const { pathStart, pathEnd, startSeconds, endSeconds } =
    plan.segments[frame.segment - 1];
  // 同一段内的采样点按时间等分。用完整计划线切分，倍速跳过的转弯也会保留。
  const fraction = (frame.seconds - startSeconds) / (endSeconds - startSeconds);
  const index = pathStart + fraction * (pathEnd - pathStart);
  // 恰好到达采样点时，两侧都排除该点，再分别接上当前位置，避免重复连线。
  const flown = plan.path.slice(0, Math.ceil(index));
  flown.push(frame.position);
  const remaining = plan.path.slice(Math.floor(index) + 1);
  remaining.unshift(frame.position);
  return { flown, remaining };
}

/** 直接按时间定位。即使某帧跳过几个转弯，也不会把上一帧的误差带到下一帧。 */
export function positionAt(
  plan: AirlinePreview,
  elapsed: number,
): FlightPosition {
  const seconds = Math.min(plan.seconds, Math.max(0, elapsed));
  // 恰好到达中间航点时进入下一段，使用下一段的航向。
  let index = 0;
  while (
    index < plan.segments.length - 1 &&
    seconds >= plan.segments[index].endSeconds
  )
    index++;
  const { line, startSeconds, endSeconds, heading } = plan.segments[index];
  const start = plan.record.waypoints[index];
  const end = plan.record.waypoints[index + 1];
  const segment = index + 1;
  if (seconds === startSeconds)
    return {
      seconds,
      segment,
      position: plan.points[index],
      altitude: start.altitude,
      heading,
    };
  if (seconds === endSeconds)
    return {
      seconds,
      segment,
      position: plan.points[index + 1],
      altitude: end.altitude,
      heading: line?.endHeading ?? heading,
    };

  const fraction = (seconds - startSeconds) / (endSeconds - startSeconds);
  const altitude = start.altitude + (end.altitude - start.altitude) * fraction;
  if (!line) {
    const position = Cartesian3.fromDegrees(
      start.longitude,
      start.latitude,
      altitude,
    );
    return { seconds, segment, position, altitude, heading };
  }
  const location = line.interpolateUsingFraction(fraction);
  const position = Cartesian3.fromRadians(
    location.longitude,
    location.latitude,
    altitude,
  );
  // 沿椭球飞行时航向会缓慢变化。距终点不足一厘米时直接沿用到达航向。
  const direction =
    line.surfaceDistance * (1 - fraction) < 0.01
      ? line.endHeading
      : new EllipsoidGeodesic(location, line.end).startHeading;
  return { seconds, segment, position, altitude, heading: direction };
}
