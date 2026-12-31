import { useState } from "react";
import { Button } from "antd";
import { useTranslation } from "react-i18next";
import {
  Cartesian3,
  ClockRange,
  ClockStep,
  ConstantPositionProperty,
  ConstantProperty,
  HeadingPitchRoll,
  JulianDate,
  Model,
  Transforms,
} from "cesium";
import { useCesiumEffect } from "@/components/CesiumMap";
import {
  positionAt,
  type AirlinePreview,
  type FlightPosition,
} from "./preview";

/** 此组件只在开始飞行后挂载，使用本次固定的飞行计划。 */
interface FlightPlayerProps {
  /** 从快照生成的航段时间表，运行中保持不变。 */
  plan: AirlinePreview;
  /** 到达终点后退出本次模拟，重新开放数据选择。 */
  onConfigure: () => void;
}

// 箭头尖端朝上。加载模型期间以及模型不可用时，都能看到位置和朝向。
const arrow =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="42" height="42"><path d="M21 3 38 38 21 30 4 38Z" fill="#ff851b" stroke="#142030" stroke-width="3" stroke-linejoin="round"/><path d="M21 11v16" stroke="white" stroke-width="3"/></svg>',
  );

function aircraftMatrix(frame: FlightPosition) {
  // Cesium 把 glTF 机头转换到局部 +X（东）。业务航向从北起算，需要先向北转 90°。
  return Transforms.headingPitchRollToFixedFrame(
    frame.position,
    new HeadingPitchRoll(frame.heading - Math.PI / 2, 0, 0),
  );
}

export function FlightPlayer({ plan, onConfigure }: FlightPlayerProps) {
  const { t } = useTranslation();
  const [reading, setReading] = useState(() => positionAt(plan, 0));
  const [modelFailed, setModelFailed] = useState(false);
  const completed = reading.seconds === plan.seconds;

  useCesiumEffect(
    (viewer) => {
      const { clock, scene } = viewer;
      const previous = {
        startTime: clock.startTime,
        currentTime: clock.currentTime,
        stopTime: clock.stopTime,
        multiplier: clock.multiplier,
        clockRange: clock.clockRange,
        shouldAnimate: clock.shouldAnimate,
        clockStep: clock.clockStep,
      };
      let active = true;
      let frame = positionAt(plan, 0);
      let model: Model | undefined;
      const iconPosition = new ConstantPositionProperty(frame.position);
      const iconRotation = new ConstantProperty(-frame.heading);
      const icon = viewer.entities.add({
        position: iconPosition,
        billboard: {
          image: arrow,
          alignedAxis: Cartesian3.UNIT_Z,
          rotation: iconRotation,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });

      function showFallback() {
        if (!active || viewer.isDestroyed()) return;
        if (model) {
          scene.primitives.remove(model);
          model = undefined;
        }
        icon.show = true;
        setModelFailed(true);
        scene.requestRender();
      }

      async function loadModel() {
        try {
          const aircraft = await Model.fromGltfAsync({
            url: import.meta.env.BASE_URL + "models/quadcopter.gltf",
            modelMatrix: aircraftMatrix(frame),
            minimumPixelSize: 88,
          });
          // 网络返回时用户可能已经退出页面，此时模型还没交给场景，需要手动销毁。
          if (!active || viewer.isDestroyed()) {
            aircraft.destroy();
            return;
          }
          model = aircraft;
          aircraft.modelMatrix = aircraftMatrix(frame);
          aircraft.readyEvent.addEventListener(() => {
            if (!active || viewer.isDestroyed() || model !== aircraft) return;
            icon.show = false;
            scene.requestRender();
          });
          // WebGL 资源出错时，等本次场景更新结束再移除图元。
          aircraft.errorEvent.addEventListener(() =>
            queueMicrotask(showFallback),
          );
          scene.primitives.add(aircraft);
          scene.requestRender();
        } catch {
          showFallback();
        }
      }
      void loadModel();

      const start = JulianDate.now();
      const stop = JulianDate.addSeconds(start, plan.seconds, new JulianDate());
      clock.clockStep = ClockStep.SYSTEM_CLOCK_MULTIPLIER;
      clock.startTime = start;
      clock.currentTime = JulianDate.clone(start);
      clock.stopTime = stop;
      clock.clockRange = ClockRange.CLAMPED;
      clock.multiplier = 1;
      clock.shouldAnimate = true;

      let lastReading = 0;
      const removeTick = clock.onTick.addEventListener(() => {
        if (!clock.shouldAnimate || !active) return;
        // 时间以 Viewer 为准。到达终点时直接使用原始总时长，避免日期换算的舍入误差。
        const finished = JulianDate.greaterThanOrEquals(
          clock.currentTime,
          stop,
        );
        const seconds = finished
          ? plan.seconds
          : JulianDate.secondsDifference(clock.currentTime, start);
        frame = positionAt(plan, seconds);
        if (model) model.modelMatrix = aircraftMatrix(frame);
        iconPosition.setValue(frame.position);
        iconRotation.setValue(-frame.heading);
        scene.requestRender();

        if (finished) clock.shouldAnimate = false;
        // 模型每帧更新，只有底部读数每 0.1 秒刷新一次，抵达时立即显示最终值。
        if (finished || seconds - lastReading >= 0.1) {
          lastReading = seconds;
          setReading(frame);
        }
      });

      return () => {
        active = false;
        removeTick();
        if (viewer.isDestroyed()) return;
        viewer.entities.remove(icon);
        if (model) scene.primitives.remove(model);
        // 归还同一个 Viewer 给配置页面，避免下次起飞沿用本次的时间范围。
        Object.assign(clock, previous);
        scene.requestRender();
      };
    },
    [plan],
  );

  return (
    <div className="flight-instruments">
      {modelFailed && (
        <div className="flight-fallback" role="status">
          {t("simulation.modelFallback")}
        </div>
      )}
      <div className="flight-readings">
        <strong className="flight-state">
          {t(completed ? "simulation.completed" : "simulation.flying")}
        </strong>
        <span>
          {t("simulation.elapsed")} <b>{reading.seconds.toFixed(1)} s</b>
        </span>
        <span>
          {t("simulation.altitude")} <b>{reading.altitude.toFixed(1)} m</b>
        </span>
        <span>
          {t("simulation.leg")}{" "}
          <b>
            {reading.segment} / {plan.segments.length}
          </b>
        </span>
        {completed && (
          <Button size="small" type="primary" onClick={onConfigure}>
            {t("simulation.configure")}
          </Button>
        )}
      </div>
    </div>
  );
}
