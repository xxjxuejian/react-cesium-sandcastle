import { Cartesian3, Cartographic, EllipsoidGeodesic } from "cesium";
import { DEFENSE_RINGS, validateKeyUnit } from "../../utils/keyUnit.js";
import type { AirlineRecord } from "../system-management/airline-management/types.js";
import type { KeyUnitRecord } from "../system-management/key-unit-management/types.js";

/** 航线详情通过检查后，地图与右侧摘要共用这一次计算的结果。 */
export interface AirlinePreview {
  /** 服务端保存的原始航线，length 只统计水平长度。 */
  record: AirlineRecord;
  /** 按航点顺序排列的三维坐标，用于放置序号。 */
  points: Cartesian3[];
  /** 计划线坐标，长航段增加中间点以贴合椭球曲率。 */
  path: Cartesian3[];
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
      const previous = waypoints[index - 1];
      const climb = altitude - previous.altitude;
      let horizontal = 0;
      // 竖直升降没有水平方向，直接连接两个高度，不能用贴地线代替。
      if (previous.longitude !== longitude || previous.latitude !== latitude) {
        let line: EllipsoidGeodesic;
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
          if (!Number.isFinite(horizontal)) throw new Error();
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
      }
      const length = Math.hypot(horizontal, climb);
      if (length === 0) throw new Error(`第 ${index} 段航线的两个航点重合`);
      distance += length;
    }
    path.push(position);
  }
  const seconds = distance / speed;
  if (!Number.isFinite(seconds) || seconds <= 0)
    throw new Error("预计用时无效");
  return { record, points, path, distance, seconds };
}
