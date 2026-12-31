import { useState } from "react";
import { Button } from "antd";
import { AimOutlined } from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import type { AlertEvent, AlertReading } from "./alerts";

/** 正常飞行时按进度展示，回放时保留本次全部事件，展开详情不会修改时钟。 */
interface AlertPanelProps {
  /** 当前帧的读数。为 null 时计算失败，只保留之前的事件记录。 */
  reading: AlertReading | null;
  /** 按模拟秒数升序排列。回放时已去掉中止后未发生的事件。 */
  events: AlertEvent[];
  /** 当前已发生的数量，范围从 0 到事件总数。 */
  count: number;
  /** 点击定位时跳到事件发生的模拟秒数。非回放状态省略，禁止提前跳转。 */
  onLocate?: (seconds: number) => void;
}

export function AlertPanel({
  reading,
  events,
  count,
  onLocate,
}: AlertPanelProps) {
  const { t } = useTranslation();
  const [limit, setLimit] = useState(20);
  const total = onLocate ? events.length : count;
  const visible = events.slice(Math.max(0, total - limit), total).reverse();
  // 长列表只渲染最近一批，当前事件较早时仍单独保留它，避免高亮跑到未加载的部分。
  if (onLocate && count > 0 && count <= total - limit)
    visible.push(events[count - 1]);
  return (
    <>
      <section className="flight-current">
        <h3>{t("simulation.currentAlert")}</h3>
        {reading ? (
          <>
            <strong data-level={reading.level}>
              {t(`simulation.${reading.level}`)}
            </strong>
            <dl>
              <dt>{t("simulation.fromCenter")}</dt>
              <dd>{reading.distance.toFixed(1)} m</dd>
              <dt>{t("simulation.altitude")}</dt>
              <dd>{reading.altitude.toFixed(1)} m</dd>
            </dl>
          </>
        ) : (
          <p>{t("simulation.unavailable")}</p>
        )}
      </section>
      <section className="flight-events">
        <h3>
          {t("simulation.events")} <span>{total}</span>
        </h3>
        {!total && <p>{t("simulation.noEvents")}</p>}
        {onLocate && total > 0 && (
          <p className="flight-replay-hint">{t("simulation.locateHint")}</p>
        )}
        {visible.map((event) => {
          const target = event.kind === "touch" ? event.hits[0] : event.level;
          return (
            <div
              className="flight-event-row"
              key={event.id}
              aria-current={onLocate && event.id === count ? "step" : undefined}
              data-future={Boolean(onLocate && event.id > count)}
            >
              <details>
                <summary>
                  <b>{event.seconds.toFixed(2)} s</b>
                  <span data-level={target}>
                    {t(
                      event.kind === "clear"
                        ? "simulation.clearAlert"
                        : `simulation.${event.kind}`,
                      { level: t(`simulation.${target}`) },
                    )}
                  </span>
                </summary>
                <div className="flight-event-info">
                  <div>
                    #{event.id} · {t(`simulation.${event.previous}`)} →{" "}
                    {t(`simulation.${event.level}`)}
                  </div>
                  <div>
                    {t("simulation.hits")} ·{" "}
                    {event.hits
                      .map((type) => t(`simulation.${type}`))
                      .join(" / ") || "—"}
                  </div>
                  <div>
                    {t("simulation.altitude")} {event.altitude.toFixed(2)} m ·{" "}
                    {t("simulation.fromCenter")} {event.distance.toFixed(2)} m
                  </div>
                  <div>
                    {t("simulation.position")} · {event.longitude.toFixed(6)}°,{" "}
                    {event.latitude.toFixed(6)}°
                  </div>
                </div>
              </details>
              {onLocate && (
                <Button
                  type="text"
                  icon={<AimOutlined />}
                  title={t("simulation.locateEvent", { id: event.id })}
                  aria-label={t("simulation.locateEvent", { id: event.id })}
                  onClick={() => onLocate(event.seconds)}
                />
              )}
            </div>
          );
        })}
        {total > limit && (
          <Button type="link" onClick={() => setLimit(limit + 20)}>
            {t("simulation.olderEvents")}
          </Button>
        )}
      </section>
    </>
  );
}
