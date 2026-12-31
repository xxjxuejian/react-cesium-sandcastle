import { useContext, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Button, Grid, theme } from "antd";
import {
  AimOutlined,
  ControlOutlined,
  NodeIndexOutlined,
  PlayCircleOutlined,
  ProfileOutlined,
  SendOutlined,
} from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import { EllipsoidTerrainProvider, SceneMode, type Viewer } from "cesium";
import { CesiumMap } from "@/components/CesiumMap";
import { MainLayoutContext } from "@/layouts/MainLayout/context";
import { DEFENSE_RINGS } from "@/utils/keyUnit";
import type { KeyUnitRecord } from "../system-management/key-unit-management/types";
import { prepareAirline, type AirlinePreview } from "./preview";
import { FlightPlayer } from "./FlightPlayer";
import { PreviewScene } from "./PreviewScene";
import { SourcePicker } from "./SourcePicker";
import "./flight.css";

// 高度统一以椭球面为零，不使用真实地形，也不启动 Cesium 内置时间轴。
const mapOptions = {
  sceneMode: SceneMode.SCENE3D,
  baseLayer: false,
  homeButton: false,
  terrainProvider: new EllipsoidTerrainProvider(),
} satisfies Viewer.ConstructorOptions;

function duration(seconds: number) {
  const total = Math.round(seconds);
  if (total === 0) return "< 1 s";
  const minutes = String(Math.floor(total / 60)).padStart(2, "0");
  return minutes + ":" + String(total % 60).padStart(2, "0");
}

/** 本次模拟独占的数据，开始后不再读取列表或编辑页中的变动。 */
interface FlightSnapshot {
  /** 起飞时的重点单位，含中心和三层防御范围。 */
  unit: KeyUnitRecord;
  /** 起飞时的完整航线和按速度计算的飞行计划。 */
  airline: AirlinePreview;
}

export default function FlightSimulation() {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const [selectedUnit, setUnit] = useState<KeyUnitRecord | null>(null);
  const [selectedAirline, setAirline] = useState<AirlinePreview | null>(null);
  const [flight, setFlight] = useState<FlightSnapshot | null>(null);
  const unit = flight?.unit ?? selectedUnit;
  const airline = flight?.airline ?? selectedAirline;
  const [showConfig, setShowConfig] = useState(true);
  const [showSummary, setShowSummary] = useState(true);
  // 窄屏只覆盖一侧面板，收起时不卸载选择器，搜索条件和在途请求仍然保留。
  const [drawer, setDrawer] = useState<"config" | "summary" | null>(null);
  const wide = Grid.useBreakpoint().xl;
  const configOpen = wide ? showConfig : drawer === "config";
  const summaryOpen = wide ? showSummary : drawer === "summary";
  const layout = useContext(MainLayoutContext);
  const compact = layout?.setCompactContent;
  const previousCompact = useRef(layout?.compactContent ?? false);

  function startFlight() {
    if (flight || !selectedUnit || !selectedAirline) return;
    // 只复制接口的普通数据。Cesium 测地线包含类方法，需从航点重新构造。
    setFlight({
      unit: structuredClone(selectedUnit),
      airline: prepareAirline(structuredClone(selectedAirline.record)),
    });
    setDrawer(null);
  }

  function configure() {
    setFlight(null);
    setUnit(null);
    setAirline(null);
    if (wide) setShowConfig(true);
    else setDrawer("config");
  }

  useLayoutEffect(() => {
    const previous = previousCompact.current;
    compact?.(true);
    return () => compact?.(previous);
  }, [compact]);

  const style = {
    "--flight-bg": token.colorBgContainer,
    "--flight-muted": token.colorTextSecondary,
    "--flight-border": token.colorBorderSecondary,
    "--flight-active": token.colorPrimary,
    "--flight-tint": token.colorPrimaryBg,
    "--flight-hover": token.colorFillTertiary,
    color: token.colorText,
  } as CSSProperties;

  return (
    <div
      className="flight"
      style={style}
      onKeyDown={(event) => {
        if (event.key === "Escape") setDrawer(null);
      }}
    >
      <header className="flex items-center justify-between gap-2 px-3 py-2">
        <Button
          icon={<ControlOutlined />}
          aria-expanded={configOpen}
          type={configOpen ? "primary" : "default"}
          onClick={() =>
            wide
              ? setShowConfig(!showConfig)
              : setDrawer(configOpen ? null : "config")
          }
        >
          {t("simulation.config")}
        </Button>
        <h2 className="hidden items-center gap-2 font-semibold sm:flex">
          <SendOutlined style={{ color: token.colorPrimary }} />
          {t("menu.flightSimulation")}
          {!flight && " · " + t("simulation.preview")}
        </h2>
        <Button
          icon={<ProfileOutlined />}
          aria-expanded={summaryOpen}
          type={summaryOpen ? "primary" : "default"}
          onClick={() =>
            wide
              ? setShowSummary(!showSummary)
              : setDrawer(summaryOpen ? null : "summary")
          }
        >
          {t("simulation.summary")}
        </Button>
      </header>
      <div className="relative flex min-h-0 flex-1">
        {!wide && drawer && (
          <button
            type="button"
            aria-label={t("simulation.close")}
            className="absolute inset-0 z-20 bg-black/30"
            onClick={() => setDrawer(null)}
          />
        )}
        <aside className="flight-side left-0" hidden={!configOpen}>
          {flight ? (
            <section>
              <h3>{t("simulation.locked")}</h3>
              <h4>
                <AimOutlined /> {unit?.name}
              </h4>
              <p>
                #{unit?.id.slice(0, 8)} · {unit?.updatedAt}
              </p>
              <h4>
                <NodeIndexOutlined /> {airline?.record.name}
              </h4>
              <p>
                #{airline?.record.id.slice(0, 8)} · {airline?.record.updatedAt}
              </p>
              <p>
                {airline?.record.speed} m/s · {duration(flight.airline.seconds)}
              </p>
            </section>
          ) : (
            <>
              <SourcePicker kind="unit" onChange={setUnit} />
              <SourcePicker kind="airline" onChange={setAirline} />
            </>
          )}
        </aside>
        <div className="flight-map relative min-w-0 flex-1">
          <CesiumMap options={mapOptions}>
            <PreviewScene unit={unit} airline={airline} />
            {flight ? (
              <FlightPlayer plan={flight.airline} onConfigure={configure} />
            ) : (
              <div className="flight-instruments">
                {unit && airline ? (
                  <Button
                    type="primary"
                    size="large"
                    icon={<PlayCircleOutlined />}
                    onClick={startFlight}
                  >
                    {t("simulation.launch")}
                  </Button>
                ) : (
                  <div className="flight-help pointer-events-none rounded px-3 py-1 text-xs text-white">
                    {t(wide ? "simulation.hint" : "simulation.mobileHint")}
                  </div>
                )}
              </div>
            )}
          </CesiumMap>
        </div>
        <aside className="flight-side right-0" hidden={!summaryOpen}>
          <section>
            <h3>
              <AimOutlined /> {t("simulation.unit")}
            </h3>
            {unit ? (
              <>
                <h4>{unit.name}</h4>
                <p>
                  {t("simulation.center")} · {unit.longitude}°, {unit.latitude}°
                </p>
              </>
            ) : (
              <p>{t("simulation.selectUnit")}</p>
            )}
            <table>
              <thead>
                <tr>
                  <th>{t("simulation.zone")}</th>
                  <th>{t("simulation.radius")}</th>
                  <th>{t("simulation.height")}</th>
                </tr>
              </thead>
              <tbody>
                {DEFENSE_RINGS.map(({ type, color }) => {
                  const ring = unit?.rings[type];
                  return (
                    <tr key={type}>
                      <td>
                        <span
                          className="mr-1 inline-block h-2 w-2 rounded-full"
                          style={{ background: color }}
                        />
                        {t(`simulation.${type}`)}
                      </td>
                      <td>{ring?.radius ?? "—"}</td>
                      <td>
                        {ring ? `${ring.minHeight}–${ring.maxHeight}` : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
          <section>
            <h3>
              <NodeIndexOutlined /> {t("simulation.airline")}
            </h3>
            {airline ? (
              <>
                <h4>{airline.record.name}</h4>
                <dl>
                  <dt>{t("simulation.points")}</dt>
                  <dd>{airline.record.waypointCount}</dd>
                  <dt>{t("simulation.speed")}</dt>
                  <dd>{airline.record.speed} m/s</dd>
                  <dt>{t("simulation.horizontal")}</dt>
                  <dd>{Number(airline.record.length.toFixed(2))} m</dd>
                  <dt>{t("simulation.distance")}</dt>
                  <dd>{Number(airline.distance.toFixed(2))} m</dd>
                  <dt>{t("simulation.duration")}</dt>
                  <dd className="flight-time">{duration(airline.seconds)}</dd>
                </dl>
              </>
            ) : (
              <p>{t("simulation.selectAirline")}</p>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
