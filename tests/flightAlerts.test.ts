import assert from "node:assert/strict";
import { test } from "node:test";
import { Cartesian3 } from "cesium";
import {
  alertAt,
  createReplay,
  planAlerts,
  replayTime,
  visibleEventCount,
} from "../src/pages/flight-simulation/alerts.js";
import {
  positionAt,
  prepareAirline,
  splitFlightPath,
} from "../src/pages/flight-simulation/preview.js";
import type { KeyUnitRecord } from "../src/pages/system-management/key-unit-management/types.js";

// 在赤道上可以用弧长直接构造已知水平距离，避免用被测函数生成预期值。
const degrees = (meters: number) => (meters / 6378137) * (180 / Math.PI);
const unit: KeyUnitRecord = {
  name: "测试单位",
  id: "test",
  longitude: 0,
  latitude: 0,
  address: "",
  remark: "",
  createdAt: "",
  updatedAt: "",
  rings: {
    core: { radius: 30, minHeight: 30, maxHeight: 70 },
    counter: { radius: 60, minHeight: 20, maxHeight: 80 },
    warning: { radius: 90, minHeight: 10, maxHeight: 90 },
  },
};

test("最内层优先，水平和高度的边界均计入命中，越界一毫米则排除", () => {
  function at(meters: number, altitude: number) {
    return alertAt(
      unit,
      Cartesian3.fromDegrees(degrees(meters), 0, altitude),
      altitude,
    );
  }
  assert.deepEqual(at(30, 30).hits, ["core", "counter", "warning"]);
  assert.equal(at(30, 70).level, "core");
  assert.equal(at(30.001, 50).level, "counter");
  assert.equal(at(60, 80).level, "counter");
  assert.equal(at(0, 90).level, "warning");
  assert.equal(at(0, 90.001).level, "none");
  assert.equal(at(90.001, 50).level, "none");
  assert.ok(Math.abs(at(50, 100).distance - 50) < 0.0001);
});

test("无法计算的坐标、高度或对跖点不能误报为安全", () => {
  assert.throws(() => alertAt(unit, Cartesian3.ZERO, 0));
  assert.throws(() => alertAt(unit, Cartesian3.fromDegrees(0, 0), NaN));
  assert.throws(() => alertAt(unit, Cartesian3.fromDegrees(180, 0), 50));
});

// 每一对数值分别是赤道上距中心的有符号距离和高度，单位均为米。
function route(...points: number[][]) {
  return prepareAirline({
    id: "test",
    name: "测试航线",
    length: 0,
    remark: "",
    createdAt: "",
    updatedAt: "",
    waypointCount: points.length,
    speed: 5,
    waypoints: points.map(([x, altitude], i) => ({
      order: i + 1,
      longitude: degrees(x),
      latitude: 0,
      altitude,
    })),
  });
}

test("A01 竖直爬升只产生六次变化，越过上界才降级，跳帧后不漏报", () => {
  const events = planAlerts(unit, route([0, 0], [0, 100]));
  assert.deepEqual(
    events.map((e) => [e.seconds, e.kind, e.level]),
    [
      [2, "enter", "warning"],
      [4, "upgrade", "counter"],
      [6, "upgrade", "core"],
      [14, "downgrade", "counter"],
      [16, "downgrade", "warning"],
      [18, "clear", "none"],
    ],
  );
  assert.deepEqual(events[2].hits, ["core", "counter", "warning"]);
  assert.equal(visibleEventCount(events, 6), 3);
  assert.equal(visibleEventCount(events, 14), 3);
  assert.equal(visibleEventCount(events, 14.001), 4);
  for (const step of [1 / 60, 8 / 60, 18]) {
    let count = 0;
    const seen: number[] = [];
    for (let time = 1; time <= 20; time += step) {
      const next = visibleEventCount(events, time);
      seen.push(...events.slice(count, next).map((e) => e.id));
      count = next;
    }
    assert.deepEqual(seen, [1, 2, 3, 4, 5, 6]);
  }
});

test("两端在外仍能检出六次水平穿越，沿高度上界保持命中", () => {
  const events = planAlerts(unit, route([-100, 70], [100, 70]));
  assert.deepEqual(
    events.map((e) => Math.round(e.seconds * 1000)),
    [2000, 8000, 14000, 26000, 32000, 38000],
  );
  assert.deepEqual(
    events.map((e) => e.level),
    ["warning", "counter", "core", "counter", "warning", "none"],
  );
  assert.equal(planAlerts(unit, route([-100, 91], [100, 91])).length, 0);
});

test("起点和终点处于核心圈，转弯、暂停和提前结束都不追加解除", () => {
  const events = planAlerts(unit, route([0, 50], [10, 40], [20, 60]));
  assert.deepEqual(
    events.map((e) => [e.seconds, e.level]),
    [[0, "core"]],
  );
  assert.equal(visibleEventCount(events, 0), 1);
  const through = planAlerts(unit, route([0, 50], [0, 100]));
  assert.equal(visibleEventCount(through, 3), 1);
  assert.equal(through[0].level, "core");
  assert.equal(visibleEventCount(through, 4), 1);
  assert.equal(visibleEventCount(through, 4.001), 2);
});

test("多层同时进入只发一次，升降交接与同一边界航点不重复", () => {
  const same = structuredClone(unit);
  for (const ring of Object.values(same.rings)) ring.minHeight = 10;
  const events = planAlerts(same, route([0, 0], [0, 10], [0, 40]));
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].hits, ["core", "counter", "warning"]);
  assert.equal(events[0].level, "core");
  const descent = planAlerts(unit, route([0, 100], [0, 90], [0, 85]));
  assert.deepEqual(
    descent.map((e) => [e.seconds, e.level]),
    [[2, "warning"]],
  );
});

test("半径相切只记录一次，折返点触边也不重复", () => {
  const tangent = structuredClone(unit);
  tangent.latitude = 0.001;
  tangent.rings.warning.radius = 110.57427582;
  for (const events of [
    planAlerts(tangent, route([-120, 50], [120, 50])),
    planAlerts(tangent, route([-120, 50], [0, 50], [120, 50])),
    planAlerts(unit, route([-120, 50], [-90, 50], [-120, 50])),
  ]) {
    assert.deepEqual(
      events.map((e) => e.kind),
      ["touch"],
    );
    assert.equal(events[0].level, "none");
    assert.deepEqual(events[0].hits, ["warning"]);
  }
});

test("从边界向外出发时先记录起点，终点刚好在边界时保留命中", () => {
  const start = planAlerts(unit, route([0, 90], [0, 110]));
  assert.deepEqual(
    start.map((e) => [e.seconds, e.kind]),
    [
      [0, "enter"],
      [0, "clear"],
    ],
  );
  assert.equal(visibleEventCount(start, 0), 1);
  assert.equal(visibleEventCount(start, 0.001), 2);
  const end = planAlerts(unit, route([0, 110], [0, 90]));
  assert.deepEqual(
    end.map((e) => [e.seconds, e.level]),
    [[4, "warning"]],
  );
});

test("斜飞取水平与高度区间的交集，只有高度符合时不能误报", () => {
  const plan = route([-150, 0], [50, 100]);
  const changes = planAlerts(unit, plan);
  // 从西向东，水平进入三个圈的比例是 0.3、0.45、0.6，高度从 0.7 起依次越过上界。
  assert.deepEqual(
    changes.map((e) => Math.round((e.seconds / plan.seconds) * 100)),
    [30, 45, 60, 70, 80, 90],
  );
  assert.equal(planAlerts(unit, route([-200, 50], [-100, 80])).length, 0);
});

test("异常测地线标出实际航段，不返回前半段的部分结果", () => {
  const far = structuredClone(unit);
  far.longitude = 180;
  const plan = route([0, 100], [0, 95], [0, 50]);
  assert.throws(() => planAlerts(far, plan), /第 2 段/);
});

test("完整回放前进和回退时位置、轨迹和圈层同步，事件总数不变", () => {
  const plan = route([0, 0], [0, 100]);
  const replay = createReplay(planAlerts(unit, plan), plan.seconds);
  const cases = [
    { time: 10, altitude: 50, level: "core", count: 3 },
    { time: 3, altitude: 15, level: "warning", count: 1 },
    { time: 19, altitude: 95, level: "none", count: 6 },
    { time: 14, altitude: 70, level: "core", count: 3 },
    { time: 0, altitude: 0, level: "none", count: 0 },
  ];
  for (const item of cases) {
    const frame = positionAt(plan, replayTime(replay, item.time));
    assert.equal(frame.altitude, item.altitude);
    assert.equal(
      alertAt(unit, frame.position, frame.altitude).level,
      item.level,
    );
    assert.deepEqual(
      splitFlightPath(plan, frame).flown.at(-1),
      Cartesian3.fromDegrees(0, 0, item.altitude),
    );
    assert.equal(visibleEventCount(replay.events, frame.seconds), item.count);
    assert.equal(replay.events.length, 6);
  }
});

test("中止回放保留实际秒数和已发生事件，快进与后退都限制在范围内", () => {
  const events = planAlerts(unit, route([0, 0], [0, 100]));
  const replay = createReplay(events, 12.345);
  assert.equal(replayTime(replay, 17), 12.345);
  assert.equal(replayTime(replay, 12.34499999999999), 12.345);
  assert.equal(replayTime(replay, -5), 0);
  assert.deepEqual(
    replay.events.map((event) => event.seconds),
    [2, 4, 6],
  );
  assert.equal(createReplay(events, 14).events.length, 3);
  assert.equal(createReplay(events, 14.001).events.length, 4);
  assert.equal(events.length, 6);
});

test("零时长回放只看起点，未触发告警也能按时间定位", () => {
  const startInCore = route([0, 50], [0, 100]);
  const replay = createReplay(planAlerts(unit, startInCore), 0);
  assert.equal(replayTime(replay, 5), 0);
  assert.equal(replay.events.length, 1);
  assert.equal(replay.events[0].level, "core");
  const high = route([-100, 100], [100, 100]);
  const quiet = createReplay(planAlerts(unit, high), high.seconds);
  assert.deepEqual(quiet.events, []);
  assert.equal(replayTime(quiet, 12), 12);
});

test("1000 个航点反复穿越三圈，跳到终点仍有 5994 条有序事件", () => {
  const points = Array.from({ length: 1000 }, (_, i) => [
    i % 2 === 0 ? -100 : 100,
    50,
  ]);
  const plan = route(...points);
  const events = planAlerts(unit, plan);
  assert.equal(visibleEventCount(events, plan.seconds), 999 * 6);
  assert.ok(
    events.every(
      (event, i) =>
        event.id === i + 1 &&
        (i === 0 || event.seconds > events[i - 1].seconds),
    ),
  );
});
