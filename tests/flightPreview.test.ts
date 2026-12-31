import assert from "node:assert/strict";
import { test } from "node:test";
import { Cartesian3 } from "cesium";
import {
  checkUnit,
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
  assert.equal(preview.path.length, 2);
  assert.ok(
    Math.abs(Cartesian3.distance(preview.path[0], preview.path[1]) - 100) <
      1e-6,
  );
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
