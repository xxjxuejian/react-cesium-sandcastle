import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Modal } from "antd";
import {
  PauseOutlined,
  RedoOutlined,
  CaretRightOutlined,
} from "@ant-design/icons";
import { useBlocker } from "react-router";
import { useTranslation } from "react-i18next";
import {
  ArcType,
  CallbackProperty,
  Cartesian3,
  ClockRange,
  ClockStep,
  Color,
  ConstantPositionProperty,
  ConstantProperty,
  HeadingPitchRoll,
  HeadingPitchRange,
  JulianDate,
  Matrix4,
  Model,
  PolylineOutlineMaterialProperty,
  Transforms,
} from "cesium";
import { useCesiumEffect } from "@/components/CesiumMap";
import type { KeyUnitRecord } from "../system-management/key-unit-management/types";
import {
  alertAt,
  createReplay,
  replayTime,
  visibleEventCount,
  type FlightReplay,
  type AlertReading,
  type AlertEvent,
} from "./alerts";
import { AlertPanel } from "./AlertPanel";
import {
  splitFlightPath,
  positionAt,
  type AirlinePreview,
  type FlightPosition,
} from "./preview";

/** 此组件只在开始飞行后挂载，使用本次固定的飞行计划。 */
interface FlightPlayerProps {
  /** 从快照生成的航段时间表，运行中保持不变。 */
  plan: AirlinePreview;
  /** 本次飞行固定的单位和圈层。 */
  unit: KeyUnitRecord;
  /** 第 0 秒的圈层读数。 */
  initialAlert: AlertReading;
  /** 本次快照预先算出的变化，按模拟秒数升序排列。 */
  events: AlertEvent[];
  /** 右侧告警面板的挂载位置，布局尚未就绪时为 null。 */
  alertPanel: HTMLDivElement | null;
  /** 是否让相机随无人机移动。 */
  following: boolean;
  /** 自然完成或手动中止后退出本次模拟，重新开放数据选择。 */
  onConfigure: () => void;
  /** 保留本次快照，从起点重新飞行。 */
  onRestart: () => void;
  /** 回放中定位事件后，让地图进入跟随视角并收起窄屏抽屉。 */
  onLocateEvent: () => void;
}

/** flying 为飞行中，paused 为暂停，completed 为到达终点，aborted 为手动中止。 */
type FlightStatus = "flying" | "paused" | "completed" | "aborted";

const followOffset = new HeadingPitchRange(0, -Math.PI / 6, 120);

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

export function FlightPlayer({
  plan,
  unit,
  initialAlert,
  events,
  alertPanel,
  following,
  onConfigure,
  onRestart,
  onLocateEvent,
}: FlightPlayerProps) {
  const { t } = useTranslation();
  const [snapshot, setReading] = useState(() => ({
    frame: positionAt(plan, 0),
    alert: initialAlert,
  }));
  const { frame: reading, alert } = snapshot;
  const [failedSegment, setFailedSegment] = useState<number | null>(null);
  // status 保留原来的完成或中止结果。回放只移动查看时间，退出时仍能恢复原画面。
  const [replay, setReplay] = useState<FlightReplay | null>(null);
  const [playingBack, setPlayingBack] = useState(false);
  const seek = useRef<((seconds: number, duration: number) => void) | null>(
    null,
  );
  const count = visibleEventCount(replay?.events ?? events, reading.seconds);
  // 面板读数有刷新间隔。暂停和切换视角时要使用地图上最新一帧的位置。
  const currentFrame = useRef(snapshot);
  const followCamera = useRef(false);
  const [modelFailed, setModelFailed] = useState(false);
  const [status, setStatus] = useState<FlightStatus>("flying");
  const [rate, setRate] = useState(1);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const ended = status === "completed" || status === "aborted";
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      !ended &&
      currentLocation.pathname !== nextLocation.pathname &&
      nextLocation.pathname !== "/login",
  );
  const leaving = blocker.state === "blocked";
  // 确认框只临时冻结时钟。取消时沿用打开前的播放状态，暂停中的飞机不会自行起飞。
  const playing = replay
    ? playingBack
    : status === "flying" && !confirmEnd && !leaving;
  let displayStatus: string = status;
  if (replay) {
    if (playingBack) displayStatus = "playingBack";
    else if (reading.seconds === replay.duration) displayStatus = "replayEnded";
    else displayStatus = "replayPaused";
  } else if (!ended && !playing) {
    displayStatus = "paused";
  }

  function openReplay() {
    const result = createReplay(events, currentFrame.current.frame.seconds);
    setReplay(result);
    setRate(1);
    seek.current?.(0, result.duration);
  }

  function jumpTo(seconds: number) {
    if (!replay) return;
    setPlayingBack(false);
    seek.current?.(replayTime(replay, seconds), replay.duration);
  }

  function locateEvent(seconds: number) {
    jumpTo(seconds);
    onLocateEvent();
  }

  function exitReplay() {
    if (!replay) return;
    setPlayingBack(false);
    seek.current?.(replay.duration, plan.seconds);
    setReplay(null);
  }

  useEffect(() => {
    if (ended) return;
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [ended]);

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
      currentFrame.current = { frame, alert: initialAlert };
      let paths = splitFlightPath(plan, frame);
      // 轨迹和模型共用同一帧。用动态折线保留竖直段，暂停时复用最后一组坐标。
      const remaining = viewer.entities.add({
        polyline: {
          positions: new CallbackProperty(() => paths.remaining, false),
          arcType: ArcType.NONE,
          width: 5,
          material: new PolylineOutlineMaterialProperty({
            color: Color.fromCssColorString("#1859ff"),
            outlineColor: Color.WHITE,
            outlineWidth: 1,
          }),
        },
      });
      const trail = viewer.entities.add({
        polyline: {
          positions: new CallbackProperty(() => paths.flown, false),
          arcType: ArcType.NONE,
          width: 8,
          material: new PolylineOutlineMaterialProperty({
            color: Color.fromCssColorString("#ffb22e"),
            outlineColor: Color.fromCssColorString("#432909"),
            outlineWidth: 1,
          }),
        },
      });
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
      let duration = plan.seconds;
      clock.clockStep = ClockStep.SYSTEM_CLOCK_MULTIPLIER;
      clock.startTime = start;
      clock.currentTime = JulianDate.clone(start);
      clock.stopTime = JulianDate.addSeconds(start, duration, new JulianDate());
      clock.clockRange = ClockRange.CLAMPED;
      clock.multiplier = 1;
      clock.shouldAnimate = false;

      function pauseInBackground() {
        if (!document.hidden) return;
        // 浏览器可能马上停止逐帧回调，先同步关掉时钟，回到前台时由用户继续。
        clock.shouldAnimate = false;
        setPlayingBack(false);
        setStatus((previous) => (previous === "flying" ? "paused" : previous));
      }
      document.addEventListener("visibilitychange", pauseInBackground);
      pauseInBackground();

      let lastReading = performance.now();
      // 自动播放和手动跳转共用一套绘制顺序，回退时重新截取轨迹，不累加旧坐标。
      function drawFrame(seconds: number, refreshNow: boolean) {
        try {
          const nextFrame = positionAt(plan, seconds);
          currentFrame.current = {
            frame: nextFrame,
            alert: alertAt(unit, nextFrame.position, nextFrame.altitude),
          };
          frame = nextFrame;
        } catch {
          // 保留最后一帧有效位置，不能把计算失败解释成已经离开所有圈层。
          clock.shouldAnimate = false;
          const segment = plan.segments.findIndex(
            (item) => seconds < item.endSeconds,
          );
          setFailedSegment(segment < 0 ? plan.segments.length : segment + 1);
          setPlayingBack(false);
          setStatus((previous) =>
            previous === "flying" ? "paused" : previous,
          );
          return false;
        }
        paths = splitFlightPath(plan, frame);
        if (followCamera.current)
          viewer.camera.lookAt(frame.position, followOffset);
        if (model) model.modelMatrix = aircraftMatrix(frame);
        iconPosition.setValue(frame.position);
        iconRotation.setValue(-frame.heading);
        scene.requestRender();

        // 只用现实时间限制 React 刷新频率，8 倍速也不让面板逐帧重绘。
        // 位置仍由 Cesium 时钟决定。列表按模拟秒数一次补全这段时间内的全部变化。
        const now = performance.now();
        if (refreshNow || now - lastReading >= 100) {
          lastReading = now;
          setReading(currentFrame.current);
        }
        return true;
      }

      // 暂停后的时钟不会主动更新模型，拖动时要同步改时间并立即绘制目标帧。
      seek.current = (seconds, limit) => {
        clock.shouldAnimate = false;
        duration = limit;
        clock.stopTime = JulianDate.addSeconds(
          start,
          duration,
          new JulianDate(),
        );
        clock.currentTime = JulianDate.addSeconds(
          start,
          seconds,
          new JulianDate(),
        );
        drawFrame(seconds, true);
      };
      const removeTick = clock.onTick.addEventListener(() => {
        if (!clock.shouldAnimate || !active) return;
        const finished = JulianDate.greaterThanOrEquals(
          clock.currentTime,
          clock.stopTime,
        );
        // 直接使用实际结束秒数，避免日期换算的舍入误差把边界事件提前或推后。
        const seconds = finished
          ? duration
          : JulianDate.secondsDifference(clock.currentTime, start);
        if (!drawFrame(seconds, finished)) return;
        if (finished) {
          clock.shouldAnimate = false;
          setPlayingBack(false);
          setStatus((previous) =>
            previous === "flying" ? "completed" : previous,
          );
        }
      });

      return () => {
        active = false;
        seek.current = null;
        removeTick();
        document.removeEventListener("visibilitychange", pauseInBackground);
        if (viewer.isDestroyed()) return;
        viewer.entities.remove(trail);
        viewer.entities.remove(remaining);
        viewer.entities.remove(icon);
        if (model) scene.primitives.remove(model);
        // 归还同一个 Viewer 给配置页面，避免下次起飞沿用本次的时间范围。
        Object.assign(clock, previous);
        scene.requestRender();
      };
    },
    [plan, unit, initialAlert],
  );

  // 按钮只修改时钟，不重新加载模型或注册第二份飞行监听。
  useCesiumEffect(
    ({ clock }) => {
      clock.multiplier = rate;
      if (playing && !document.hidden) {
        // 后台期间可能没有任何渲染帧。先在暂停状态刷新时钟基准，避免把等待时间算进航程。
        if (!clock.shouldAnimate) clock.tick();
        clock.shouldAnimate = true;
      } else {
        clock.shouldAnimate = false;
        setReading(currentFrame.current);
      }
    },
    [playing, rate],
  );

  useCesiumEffect(
    (viewer) => {
      if (!following) return;
      followCamera.current = true;
      // 暂停时没有下一帧，点击跟随也要立即定位。
      viewer.camera.lookAt(currentFrame.current.frame.position, followOffset);
      viewer.scene.requestRender();
      return () => {
        followCamera.current = false;
        if (viewer.isDestroyed()) return;
        // lookAt 将局部原点移到了飞机上，退出时恢复世界坐标，允许自由操作。
        viewer.camera.lookAtTransform(Matrix4.IDENTITY);
        viewer.scene.requestRender();
      };
    },
    [following],
  );

  return (
    <div className="flight-instruments">
      {/* 面板显示在地图外侧，仍由播放器驱动。收起时不丢失展开的事件，重飞时一并清空。 */}
      {alertPanel &&
        createPortal(
          <AlertPanel
            reading={failedSegment === null ? alert : null}
            events={replay?.events ?? events}
            count={count}
            onLocate={
              replay && failedSegment === null ? locateEvent : undefined
            }
          />,
          alertPanel,
        )}
      {failedSegment !== null ? (
        <div className="flight-fallback" role="alert">
          {t("simulation.alertError", { segment: failedSegment })}
        </div>
      ) : (
        <div
          className="flight-alert-chip"
          data-level={alert.level}
          role="status"
        >
          {t(`simulation.${alert.level}`)}
        </div>
      )}
      {modelFailed && (
        <div className="flight-fallback" role="status">
          {t("simulation.modelFallback")}
        </div>
      )}
      <div className="flight-console" data-replay={Boolean(replay)}>
        <div className="flight-readings">
          <strong
            className="flight-state"
            data-status={displayStatus}
            role="status"
          >
            {t(`simulation.${displayStatus}`)}
          </strong>
          <span>
            {t("simulation.speed")} <b>{plan.record.speed} m/s</b>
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
        </div>
        <div className="flight-timeline">
          <b>{reading.seconds.toFixed(1)} s</b>
          {replay ? (
            <input
              type="range"
              aria-label={t("simulation.replayTime")}
              aria-valuetext={reading.seconds.toFixed(2) + " s"}
              min={0}
              max={replay.duration}
              step="any"
              disabled={replay.duration === 0}
              value={reading.seconds}
              onPointerDown={() => setPlayingBack(false)}
              onKeyDown={(event) => {
                // 直接使用原始秒数，避免滑块把带小数的中止时间舍入后停在终点前。
                if (event.key === "Home" || event.key === "End") {
                  event.preventDefault();
                  jumpTo(event.key === "Home" ? 0 : replay.duration);
                  return;
                }
                // 方向键按模拟秒精确移动，避免不同浏览器使用不同的默认步长。
                if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                  event.preventDefault();
                  jumpTo(
                    currentFrame.current.frame.seconds +
                      (event.key === "ArrowLeft" ? -1 : 1),
                  );
                }
              }}
              onChange={(event) => jumpTo(event.currentTarget.valueAsNumber)}
            />
          ) : (
            <progress
              aria-label={t("simulation.elapsed")}
              value={reading.seconds}
              max={plan.seconds}
            />
          )}
          <span>{(replay?.duration ?? plan.seconds).toFixed(1)} s</span>
        </div>
        <div className="flight-controls">
          {failedSegment !== null ? (
            <Button onClick={onConfigure}>{t("simulation.configure")}</Button>
          ) : ended && !replay ? (
            <>
              <Button
                type="primary"
                icon={<CaretRightOutlined />}
                onClick={openReplay}
              >
                {t("simulation.review")}
              </Button>
              <Button icon={<RedoOutlined />} onClick={onRestart}>
                {t("simulation.replay")}
              </Button>
              <Button onClick={onConfigure}>{t("simulation.configure")}</Button>
            </>
          ) : (
            <>
              {replay ? (
                <>
                  <Button
                    disabled={replay.duration === 0}
                    aria-label={t("simulation.backFive")}
                    onClick={() =>
                      jumpTo(currentFrame.current.frame.seconds - 5)
                    }
                  >
                    −5 s
                  </Button>
                  <Button
                    type="primary"
                    icon={
                      playingBack ? <PauseOutlined /> : <CaretRightOutlined />
                    }
                    disabled={replay.duration === 0}
                    onClick={() => {
                      if (
                        !playingBack &&
                        currentFrame.current.frame.seconds >= replay.duration
                      )
                        jumpTo(0);
                      setPlayingBack(!playingBack);
                    }}
                  >
                    {t(playingBack ? "simulation.pause" : "simulation.play")}
                  </Button>
                  <Button
                    disabled={replay.duration === 0}
                    aria-label={t("simulation.forwardFive")}
                    onClick={() =>
                      jumpTo(currentFrame.current.frame.seconds + 5)
                    }
                  >
                    +5 s
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    type="primary"
                    icon={
                      status === "paused" ? (
                        <CaretRightOutlined />
                      ) : (
                        <PauseOutlined />
                      )
                    }
                    onClick={() =>
                      setStatus(status === "paused" ? "flying" : "paused")
                    }
                  >
                    {t(
                      status === "paused"
                        ? "simulation.resume"
                        : "simulation.pause",
                    )}
                  </Button>
                  <Button danger onClick={() => setConfirmEnd(true)}>
                    {t("simulation.stop")}
                  </Button>
                </>
              )}
              <select
                disabled={replay?.duration === 0}
                aria-label={t("simulation.rate")}
                value={rate}
                onChange={(event) => setRate(Number(event.target.value))}
              >
                {[0.5, 1, 2, 4, 8].map((speed) => (
                  <option key={speed} value={speed}>
                    {speed}×
                  </option>
                ))}
              </select>
              {replay && (
                <Button onClick={exitReplay}>
                  {t("simulation.exitReplay")}
                </Button>
              )}
            </>
          )}
        </div>
      </div>
      <Modal
        open={confirmEnd || leaving}
        title={t(leaving ? "simulation.leaveTitle" : "simulation.stopTitle")}
        okText={t(leaving ? "simulation.leave" : "simulation.stop")}
        cancelText={t("simulation.cancel")}
        okButtonProps={{ danger: true }}
        onCancel={() => {
          if (blocker.state === "blocked") blocker.reset();
          else setConfirmEnd(false);
        }}
        onOk={() => {
          if (blocker.state === "blocked") blocker.proceed();
          else {
            setStatus("aborted");
            setConfirmEnd(false);
          }
        }}
      >
        {t(leaving ? "simulation.leaveHint" : "simulation.stopHint")}
      </Modal>
    </div>
  );
}
