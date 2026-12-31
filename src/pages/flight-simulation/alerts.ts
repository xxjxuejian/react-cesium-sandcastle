import {
  Cartesian3,
  Cartographic,
  EllipsoidGeodesic,
  Math as CesiumMath,
} from "cesium";
import { DEFENSE_RINGS } from "../../utils/keyUnit.js";
import type {
  DefenseRing,
  DefenseRingType,
  KeyUnitRecord,
} from "../system-management/key-unit-management/types.js";
import { positionAt, type AirlinePreview } from "./preview.js";

/** core、counter、warning 依次为核心、反制、警戒，none 表示未命中。 */
export type AlertLevel = DefenseRingType | "none";

/** 当前位置的告警读数，保留计算精度，显示时再取舍小数。 */
export interface AlertReading {
  /** 离重点单位中心的椭球表面距离，单位为米。 */
  distance: number;
  /** 相对零高度椭球面的高度，单位为米。 */
  altitude: number;
  /** 经度，单位为度。 */
  longitude: number;
  /** 纬度，单位为度。 */
  latitude: number;
  /** 从内到外的全部命中圈层。 */
  hits: DefenseRingType[];
  /** 主提示只显示最高级别。 */
  level: AlertLevel;
}

// 水平距离允许 0.1 毫米的数值误差，避免坐标来回转换把边界点推到圈外。
const distanceTolerance = 0.0001;

function distanceToCenter(center: Cartographic, point: Cartographic) {
  // 与航线预览采用同样的对跖点保护，避免测地线迭代无法收敛。
  const angle = Cartesian3.angleBetween(
    Cartesian3.fromRadians(center.longitude, center.latitude),
    Cartesian3.fromRadians(point.longitude, point.latitude),
  );
  if (!Number.isFinite(angle) || angle >= Math.PI - 0.0125)
    throw new Error("无法可靠计算到单位中心的距离");
  const distance = new EllipsoidGeodesic(center, point).surfaceDistance;
  if (!Number.isFinite(distance)) throw new Error("水平距离无效");
  return distance;
}

/** 只在水平方向计算测地线，高度直接使用飞行计划的插值结果。 */
export function alertAt(
  unit: KeyUnitRecord,
  position: Cartesian3,
  altitude: number,
): AlertReading {
  const point = Cartographic.fromCartesian(position);
  if (!point || !Number.isFinite(altitude))
    throw new Error("飞行位置或高度无效");
  const center = Cartographic.fromDegrees(unit.longitude, unit.latitude);
  const distance = distanceToCenter(center, point);
  const hits: DefenseRingType[] = [];
  for (const { type } of DEFENSE_RINGS) {
    const ring = unit.rings[type];
    if (
      distance <= ring.radius + distanceTolerance &&
      altitude >= ring.minHeight &&
      altitude <= ring.maxHeight
    )
      hits.push(type);
  }
  return {
    distance,
    altitude,
    longitude: CesiumMath.toDegrees(point.longitude),
    latitude: CesiumMath.toDegrees(point.latitude),
    hits,
    level: hits[0] ?? "none",
  };
}

/** 一次最高等级变化。单点相切时 hits 保留接触的圈层，level 不变。 */
export interface AlertEvent extends AlertReading {
  /** 本次飞行内从 1 开始的连续序号。 */
  id: number;
  /** 从起飞到边界交点的模拟秒数。 */
  seconds: number;
  /** 变化前的主告警等级。 */
  previous: AlertLevel;
  /** enter 进入、upgrade 升级、downgrade 降级、clear 解除、touch 仅触及边界。 */
  kind: "enter" | "upgrade" | "downgrade" | "clear" | "touch";
}

/** 同一圈层内连续飞行的时间段，两个端点均计入命中。 */
interface Interval {
  /** 进入圈层的模拟秒数。 */
  start: number;
  /** 最后仍在圈内的模拟秒数，与 start 相同表示单点接触。 */
  end: number;
}

/** 以航段起点为 0、终点为 1，先用高度限制搜索范围。 */
function crossing(
  plan: AirlinePreview,
  index: number,
  center: Cartographic,
  ring: DefenseRing,
): Interval | null {
  const segment = plan.segments[index];
  const start = plan.record.waypoints[index];
  const climb = plan.record.waypoints[index + 1].altitude - start.altitude;
  let left = 0;
  let right = 1;
  if (climb === 0) {
    if (start.altitude < ring.minHeight || start.altitude > ring.maxHeight)
      return null;
  } else {
    const a = (ring.minHeight - start.altitude) / climb;
    const b = (ring.maxHeight - start.altitude) / climb;
    left = Math.max(0, Math.min(a, b));
    right = Math.min(1, Math.max(a, b));
    if (left > right) return null;
  }

  const line = segment.line;
  if (!line) {
    // 竖直航段的经纬度不变，整段只需检查一个水平位置。
    const point = Cartographic.fromDegrees(start.longitude, start.latitude);
    if (distanceToCenter(center, point) > ring.radius + distanceTolerance)
      return null;
  } else {
    // 负值表示在圈内。只检查两端会漏掉从圈外飞到另一侧圈外的航段。
    const gap = (fraction: number) =>
      distanceToCenter(center, line.interpolateUsingFraction(fraction)) -
      ring.radius;
    const first = gap(left);
    const last = gap(right);
    // 即使全程直奔圆心也碰不到边界时，跳过后续搜索。
    if (
      Math.max(first, last) >
      line.surfaceDistance * (right - left) + distanceTolerance
    )
      return null;

    let inside = first < last ? left : right;
    if (Math.min(first, last) >= -distanceTolerance) {
      // 两端都没有明确进入时，三分查找距离最近的位置，再分别向两侧查交点。
      let low = left;
      let high = right;
      for (
        let i = 0;
        i < 72 && (high - low) * line.surfaceDistance > 0.00001;
        i++
      ) {
        const third = (high - low) / 3;
        if (gap(low + third) < gap(high - third)) high -= third;
        else low += third;
      }
      const middle = (low + high) / 2;
      if (gap(middle) < Math.min(first, last)) inside = middle;
      const minimum = gap(inside);
      if (minimum > distanceTolerance) return null;
      if (minimum >= -distanceTolerance) {
        // 航点处的相切使用原始时间，让相邻两段可以合并。
        if (Math.abs(first) <= distanceTolerance) inside = left;
        else if (Math.abs(last) <= distanceTolerance) inside = right;
        left = right = inside;
      }
    }
    // 已知一内一外，二分查找边界。固定迭代次数使结果与播放帧率无关。
    function boundary(outside: number) {
      let inner = inside;
      for (let i = 0; i < 52; i++) {
        const mid = (outside + inner) / 2;
        if (gap(mid) > 0) outside = mid;
        else inner = mid;
      }
      return inner;
    }
    if (left < right) {
      if (first > distanceTolerance) left = boundary(left);
      if (last > distanceTolerance) right = boundary(right);
    }
  }
  function seconds(fraction: number) {
    if (fraction === 1) return segment.endSeconds;
    return (
      segment.startSeconds +
      (segment.endSeconds - segment.startSeconds) * fraction
    );
  }
  return { start: seconds(left), end: seconds(right) };
}

/** 预计算失败时由页面提示具体航段，阻止带错误结果的飞行。 */
export class AlertCalculationError extends Error {
  /** 出错航段序号，从 1 开始。 */
  segment: number;
  constructor(segment: number) {
    super(`第 ${segment} 段无法计算告警`);
    this.segment = segment;
  }
}

/** 同一时刻可能同时进入或离开多圈，先合并再决定主状态。 */
interface Boundary {
  /** 到达该时刻即命中的圈层。 */
  enter: DefenseRingType[];
  /** 越过该时刻才退出的圈层。 */
  exit: DefenseRingType[];
}

/** 起飞前只计算一次，播放时按模拟秒数显示已发生的部分。 */
export function planAlerts(unit: KeyUnitRecord, plan: AirlinePreview) {
  const center = Cartographic.fromDegrees(unit.longitude, unit.latitude);
  const boundaries = new Map<number, Boundary>();
  function boundaryAt(seconds: number) {
    let boundary = boundaries.get(seconds);
    if (!boundary) {
      boundary = { enter: [], exit: [] };
      boundaries.set(seconds, boundary);
    }
    return boundary;
  }
  for (const { type } of DEFENSE_RINGS) {
    const intervals: Interval[] = [];
    for (let i = 0; i < plan.segments.length; i++) {
      let interval;
      try {
        interval = crossing(plan, i, center, unit.rings[type]);
      } catch {
        throw new AlertCalculationError(i + 1);
      }
      if (!interval) continue;
      const previous = intervals.at(-1);
      if (previous && previous.end === interval.start)
        previous.end = interval.end;
      else intervals.push(interval);
    }
    for (const interval of intervals) {
      boundaryAt(interval.start).enter.push(type);
      // 飞行到终点即停止，不能在末点额外补一条解除。
      if (interval.end < plan.seconds) boundaryAt(interval.end).exit.push(type);
    }
  }

  const events: AlertEvent[] = [];
  const active = new Set<DefenseRingType>();
  const levels = DEFENSE_RINGS.map((ring) => ring.type);
  for (const seconds of [...boundaries.keys()].sort((a, b) => a - b)) {
    const boundary = boundaries.get(seconds)!;
    for (const type of boundary.enter) active.add(type);
    const atBoundary = levels.filter((type) => active.has(type));
    for (const type of boundary.exit) active.delete(type);
    const after = levels.filter((type) => active.has(type));
    function record(
      kind: AlertEvent["kind"],
      hits: DefenseRingType[],
      level: AlertLevel,
    ) {
      const frame = positionAt(plan, seconds);
      let reading;
      try {
        reading = alertAt(unit, frame.position, frame.altitude);
      } catch {
        throw new AlertCalculationError(frame.segment);
      }
      const previous = events.at(-1)?.level ?? "none";
      events.push({
        ...reading,
        id: events.length + 1,
        seconds,
        kind,
        previous,
        hits,
        level,
      });
    }
    // 起点在边界并立即向外飞时，先记起点命中，离开后再解除。
    if (seconds === 0 && atBoundary.length)
      record("enter", atBoundary, atBoundary[0]);
    const previous = events.at(-1)?.level ?? "none";
    const level: AlertLevel = after.at(0) ?? "none";
    if (level === previous) {
      if (atBoundary.length > after.length && seconds !== 0)
        record("touch", atBoundary, previous);
    } else if (previous === "none") record("enter", after, level);
    else if (level === "none") record("clear", after, level);
    else if (levels.indexOf(level) < levels.indexOf(previous))
      record("upgrade", after, level);
    else record("downgrade", after, level);
  }
  return events;
}

/** 查找已发生事件的数量。降级和解除必须越过边界，其他变化在抵达时生效。 */
export function visibleEventCount(events: AlertEvent[], seconds: number) {
  let low = 0;
  let high = events.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const event = events[middle];
    const exiting = event.kind === "downgrade" || event.kind === "clear";
    if (exiting ? seconds > event.seconds : seconds >= event.seconds)
      low = middle + 1;
    else high = middle;
  }
  return low;
}

/** 本次飞行的回放范围。只在当前页面使用，拖动时间轴不会改写它。 */
export interface FlightReplay {
  /** 实际结束时刻，单位为模拟秒。中止时短于计划时长，零表示尚未离开起点。 */
  duration: number;
  /** 从起点到实际停止时已经发生的全部事件，保持原来的顺序和编号。 */
  events: AlertEvent[];
}

/** 复用飞行时的边界规则，恰好停在上界时不会把下一次降级算进回放。 */
export function createReplay(
  events: AlertEvent[],
  duration: number,
): FlightReplay {
  return {
    duration,
    events: events.slice(0, visibleEventCount(events, duration)),
  };
}

/** 拖动、前后跳转和事件定位都不能越过本次实际飞过的时间。 */
export function replayTime(replay: FlightReplay, seconds: number) {
  // 原生滑块会舍入末尾小数，拖到最右侧时还原实际结束秒数。
  if (Math.abs(replay.duration - seconds) < 1e-9) return replay.duration;
  return Math.max(0, Math.min(replay.duration, seconds));
}
