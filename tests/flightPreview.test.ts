import assert from "node:assert/strict";
import { test } from "node:test";
import { Cartesian3, Cartographic } from "cesium";
import {
  checkUnit,
  splitFlightPath,
  positionAt,
  prepareAirline,
} from "../src/pages/flight-simulation/preview.js";
import type { AirlineRecord } from "../src/pages/system-management/airline-management/types.js";
import type { KeyUnitRecord } from "../src/pages/system-management/key-unit-management/types.js";

const vertical: AirlineRecord = {
  id: "test",
  name: "垂直爬升",
  length: 0,
  speed: 5,
  waypointCount: 2,
  remark: "",
  createdAt: "",
  updatedAt: "",
  waypoints: [
    { order: 1, longitude: 120.142, latitude: 30.245, altitude: 0 },
    { order: 2, longitude: 120.142, latitude: 30.245, altitude: 100 },
  ],
};

test("竖直航段保留两个端点，预计时长包含高度差", () => {
  const preview = prepareAirline(vertical);
  assert.equal(preview.distance, 100);
  assert.equal(preview.seconds, 20);
  for (const seconds of [0, 10, 20]) {
    const frame = positionAt(preview, seconds);
    assert.equal(frame.altitude, seconds * 5);
    assert.equal(frame.heading, 0);
    assert.deepEqual(
      frame.position,
      Cartesian3.fromDegrees(120.142, 30.245, seconds * 5),
    );
  }
  assert.deepEqual(positionAt(preview, -1), positionAt(preview, 0));
  assert.deepEqual(positionAt(preview, 25), positionAt(preview, 20));
  assert.equal(preview.path.length, 2);
  assert.ok(
    Math.abs(Cartesian3.distance(preview.path[0], preview.path[1]) - 100) <
      1e-6,
  );
});

test("竖直飞行中止时轨迹只到当前高度，重飞从一个起点开始", () => {
  const plan = prepareAirline(vertical);
  const halfway = positionAt(plan, 10);
  const stopped = splitFlightPath(plan, halfway);
  assert.deepEqual(stopped.remaining, [halfway.position, plan.points[1]]);
  assert.deepEqual(splitFlightPath(plan, positionAt(plan, 0)), {
    flown: [plan.points[0]],
    remaining: plan.path,
  });
  assert.deepEqual(splitFlightPath(plan, positionAt(plan, 20)), {
    flown: plan.path,
    remaining: [plan.points[1]],
  });
  assert.deepEqual(stopped.flown, [plan.points[0], halfway.position]);
});

test("斜飞后垂直下降，逐段累加三维航程，采样点不改变原航点", () => {
  // 赤道上 3000 米，爬升 4000 米，再原地下落 4000 米。
  const longitude = ((3000 / 6378137) * 180) / Math.PI;
  const preview = prepareAirline({
    ...vertical,
    waypointCount: 3,
    waypoints: [
      { order: 1, longitude: 0, latitude: 0, altitude: 0 },
      { order: 2, longitude, latitude: 0, altitude: 4000 },
      { order: 3, longitude, latitude: 0, altitude: 0 },
    ],
  });
  assert.ok(Math.abs(preview.distance - 9000) < 1e-4);
  assert.equal(preview.points.length, 3);
  assert.ok(preview.path.length > 3);
  assert.deepEqual(preview.path.slice(-2), preview.points.slice(-2));
  const first = preview.segments[0];
  assert.ok(Math.abs(first.length - 5000) < 1e-4);
  assert.ok(Math.abs(first.endSeconds - 1000) < 1e-4);
  const midway = positionAt(preview, first.endSeconds / 2);
  const trail = splitFlightPath(preview, midway).flown;
  assert.equal(trail.at(-1), midway.position);
  assert.equal(trail[1], preview.path[1]);
  assert.ok(!trail.includes(preview.points[1]));
  const remaining = splitFlightPath(preview, midway).remaining;
  assert.equal(remaining[0], midway.position);
  assert.deepEqual(remaining.slice(1), preview.path.slice(trail.length - 1));
  assert.equal(midway.altitude, 2000);
  assert.ok(
    Cartesian3.distance(
      midway.position,
      Cartesian3.fromDegrees(longitude / 2, 0, 2000),
    ) < 1e-4,
  );
  const turn = positionAt(preview, first.endSeconds);
  assert.equal(turn.segment, 2);
  assert.deepEqual(turn.position, preview.points[1]);
  assert.deepEqual(
    splitFlightPath(preview, turn).flown,
    preview.path.slice(0, -1),
  );
  const descent = positionAt(preview, first.endSeconds + 400);
  assert.ok(Math.abs(descent.altitude - 2000) < 1e-6);
  assert.ok(Math.abs(descent.heading - Math.PI / 2) < 1e-8);
  assert.deepEqual(splitFlightPath(preview, descent).flown, [
    ...preview.path.slice(0, -1),
    descent.position,
  ]);
});

test("同点、无效速度、异常高度与对跖点不提交给地图", () => {
  assert.throws(() => prepareAirline({ ...vertical, speed: 0 }), /速度/);
  const [start, end] = vertical.waypoints;
  assert.throws(
    () =>
      prepareAirline({
        ...vertical,
        waypoints: [start, { ...end, altitude: 0 }],
      }),
    /第 1 段/,
  );
  assert.throws(
    () =>
      prepareAirline({
        ...vertical,
        waypoints: [start, { ...end, altitude: Infinity }],
      }),
    /第 2 个航点/,
  );
  assert.throws(
    () =>
      prepareAirline({
        ...vertical,
        waypoints: [
          start,
          {
            ...end,
            longitude: start.longitude - 180,
            latitude: -start.latitude,
          },
        ],
      }),
    /水平距离/,
  );
});

test("闭合航线按原顺序保留 1000 个航点", () => {
  const waypoints = Array.from({ length: 1000 }, (_, index) => ({
    ...vertical.waypoints[0],
    order: index + 1,
    altitude: index === 999 ? 0 : index,
  }));
  const preview = prepareAirline({
    ...vertical,
    waypoints,
    waypointCount: 1000,
  });
  assert.equal(preview.points.length, 1000);
  assert.equal(preview.distance, 1996);
  assert.deepEqual(preview.path.at(-1), preview.path[0]);
  assert.equal(positionAt(preview, preview.seconds).segment, 999);
  assert.deepEqual(
    positionAt(preview, preview.seconds).position,
    preview.points[0],
  );
});

test("先爬升再向东、向北、向西，连续转弯或跳帧都按同一时刻定位", () => {
  const waypoints = [
    [0, 0, 0],
    [0, 0, 100],
    [0.001, 0, 100],
    [0.001, 0.003, 100],
    [0, 0.003, 100],
  ].map(([longitude, latitude, altitude], index) => ({
    longitude,
    latitude,
    altitude,
    order: index + 1,
  }));
  const plan = prepareAirline({
    ...vertical,
    waypoints,
    waypointCount: waypoints.length,
  });
  const [climb, east, north, west] = plan.segments;
  assert.equal(climb.endSeconds, 20);
  assert.ok(Math.abs(positionAt(plan, 0).heading - Math.PI / 2) < 1e-8);
  assert.equal(positionAt(plan, 20).segment, 2);
  assert.ok(north.length > east.length * 2);
  assert.ok(Math.abs(positionAt(plan, north.startSeconds).heading) < 1e-8);
  assert.ok(
    Math.abs(positionAt(plan, west.startSeconds).heading + Math.PI / 2) < 1e-7,
  );
  const time = (west.startSeconds + west.endSeconds) / 2;
  const direct = positionAt(plan, time);
  assert.equal(direct.altitude, 100);
  assert.ok(
    Math.abs(
      Cartographic.fromCartesian(direct.position).longitude -
        (0.0005 * Math.PI) / 180,
    ) < 1e-10,
  );
  for (const step of [1 / 60, 1 / 5, 30]) {
    for (let second = 0; second < time; second += step)
      positionAt(plan, second);
    assert.deepEqual(positionAt(plan, time), direct);
  }
});

test("一次跨过多个转弯时保留中间航点，恰好到达航点时不重复连接", () => {
  const waypoints = [
    [0, 0],
    [0.001, 0],
    [0.001, 0.001],
    [0, 0.001],
    [0, 0],
  ].map(([longitude, latitude], index) => ({
    longitude,
    latitude,
    altitude: 20,
    order: index + 1,
  }));
  const plan = prepareAirline({
    ...vertical,
    waypoints,
    waypointCount: waypoints.length,
  });
  const last = plan.segments[3];
  const frame = positionAt(plan, (last.startSeconds + last.endSeconds) / 2);
  assert.deepEqual(splitFlightPath(plan, frame).flown, [
    ...plan.points.slice(0, 4),
    frame.position,
  ]);
  assert.deepEqual(
    splitFlightPath(plan, positionAt(plan, last.startSeconds)).flown,
    plan.points.slice(0, 4),
  );
  assert.deepEqual(
    splitFlightPath(plan, positionAt(plan, plan.seconds)).flown,
    plan.points,
  );
});

test("过大的防御圈不能直接传给 Cesium", () => {
  const unit: KeyUnitRecord = {
    id: "test",
    name: "测试",
    address: "",
    remark: "",
    longitude: 120,
    latitude: 30,
    createdAt: "",
    updatedAt: "",
    rings: {
      core: { radius: 30, minHeight: 30, maxHeight: 70 },
      counter: { radius: 60, minHeight: 20, maxHeight: 80 },
      warning: { radius: 90, minHeight: 10, maxHeight: 90 },
    },
  };
  assert.doesNotThrow(() => checkUnit(unit));
  unit.rings.warning.radius = 10000001;
  assert.throws(() => checkUnit(unit), /警戒圈/);
});
