import {
  AimOutlined,
  NodeIndexOutlined,
  FullscreenOutlined,
  SendOutlined,
} from "@ant-design/icons";
import { Button, Space } from "antd";
import { useTranslation } from "react-i18next";
import {
  ArcType,
  BoundingSphere,
  Cartesian2,
  Cartesian3,
  Color,
  HeadingPitchRange,
  HorizontalOrigin,
  PolylineOutlineMaterialProperty,
  Rectangle,
  ScreenSpaceEventType,
  type Entity,
  type Viewer,
} from "cesium";
import { useCesium, useCesiumEffect } from "@/components/CesiumMap";
import { MapToolbar } from "@/components/CesiumMapTools/MapToolbar";
import { useBasemap } from "@/components/CesiumMapTools/useBasemap";
import { DEFENSE_RINGS } from "@/utils/keyUnit";
import type { KeyUnitRecord } from "../system-management/key-unit-management/types";
import type { AirlinePreview } from "./preview";

/** 两项独立加载，任一项为空时仍可查看另一项。 */
interface PreviewProps {
  /** 重点单位完整记录，null 表示尚未加载。 */
  unit: KeyUnitRecord | null;
  /** 已通过校验的计划线，null 表示尚未加载。 */
  airline: AirlinePreview | null;
  /** 为 true 时由播放器控制相机，调整面板大小也不重新取景。 */
  following: boolean;
  /** 切换跟随与全景。配置阶段省略，此时只能定位预览对象。 */
  onFollowChange?: (following: boolean) => void;
}

/** 让外圈最高点、最低点和航点都进入画面。倾斜观察才能看清垂直升降。 */
function locate(
  viewer: Viewer,
  unit: KeyUnitRecord | null,
  airline: AirlinePreview | null,
) {
  const bounds: BoundingSphere[] = [];
  if (unit) {
    const outer = unit.rings.warning;
    bounds.push(
      new BoundingSphere(
        Cartesian3.fromDegrees(
          unit.longitude,
          unit.latitude,
          outer.maxHeight / 2,
        ),
        Math.hypot(outer.radius, outer.maxHeight / 2),
      ),
    );
  }
  if (airline) bounds.push(BoundingSphere.fromPoints(airline.path));
  if (!bounds.length) {
    viewer.camera.setView({
      destination: Rectangle.fromDegrees(120.07, 30.17, 120.28, 30.34),
    });
    return;
  }
  const sphere = BoundingSphere.fromBoundingSpheres(bounds);
  const canvas = viewer.scene.canvas;
  const width = Math.max(1, canvas.clientWidth);
  const aspect = width / Math.max(1, canvas.clientHeight);
  // 除了适应长宽比，还要给左右两端的起终点标签各预留约 80 像素。
  const labelPadding = width / Math.max(width / 2, width - 160);
  const range =
    Math.max(10, sphere.radius) *
    Math.max(3, 2.3 * aspect, (1.9 * labelPadding) / Math.min(aspect, 1));
  viewer.camera.flyToBoundingSphere(sphere, {
    duration: 0,
    offset: new HeadingPitchRange(0, -Math.PI / 5, range),
  });
  viewer.scene.requestRender();
}

const blue = Color.fromCssColorString("#1859ff");
const labelStyle = {
  font: "bold 14px sans-serif",
  showBackground: true,
  backgroundColor: Color.fromCssColorString("#102444").withAlpha(0.88),
  backgroundPadding: new Cartesian2(6, 4),
  disableDepthTestDistance: Number.POSITIVE_INFINITY,
};

/** 只在 CesiumMap 创建 Viewer 后挂载，底图和业务图形都使用同一张地图。 */
export function PreviewScene({
  unit,
  airline,
  following,
  onFollowChange,
}: PreviewProps) {
  const viewer = useCesium();
  const basemap = useBasemap("tianditu");
  const previewing = !onFollowChange;
  const { t } = useTranslation();

  useCesiumEffect((map) => {
    map.scene.globe.baseColor = Color.fromCssColorString("#dce6ed");
    map.screenSpaceEventHandler.removeInputAction(
      ScreenSpaceEventType.LEFT_DOUBLE_CLICK,
    );
    map.scene.screenSpaceCameraController.zoomFactor = 1.8;
    return () => {
      if (!map.isDestroyed()) map.camera.cancelFlight();
    };
  }, []);

  useCesiumEffect(
    (map) => {
      if (!unit) return;
      const position = Cartesian3.fromDegrees(unit.longitude, unit.latitude);
      const entities: Entity[] = [];
      for (const { type, color } of DEFENSE_RINGS) {
        const ring = unit.rings[type];
        const fill = Color.fromCssColorString(color);
        entities.push(
          map.entities.add({
            position,
            ellipse: {
              semiMajorAxis: ring.radius,
              semiMinorAxis: ring.radius,
              height: ring.maxHeight,
              extrudedHeight: ring.minHeight,
              material: fill.withAlpha(0.1),
              outline: true,
              outlineColor: fill,
              numberOfVerticalLines: 8,
            },
          }),
        );
      }
      entities.push(
        map.entities.add({
          position,
          point: {
            pixelSize: 16,
            color: Color.WHITE,
            outlineColor: Color.BLACK,
            outlineWidth: 2,
          },
          label: {
            ...labelStyle,
            text: unit.name,
            pixelOffset: new Cartesian2(0, 30),
          },
        }),
      );
      return () => {
        if (map.isDestroyed()) return;
        entities.forEach((entity) => map.entities.remove(entity));
        map.scene.requestRender();
      };
    },
    [unit],
  );

  useCesiumEffect(
    (map) => {
      if (!airline) return;
      const entities: Entity[] = [];
      // 起飞后由播放器接管折线，航点和标签继续保留。
      if (previewing) {
        entities.push(
          map.entities.add({
            polyline: {
              positions: airline.path,
              arcType: ArcType.NONE,
              width: 5,
              material: new PolylineOutlineMaterialProperty({
                color: blue,
                outlineColor: Color.WHITE,
                outlineWidth: 1,
              }),
            },
          }),
        );
      }
      airline.points.forEach((position, index) => {
        const start = index === 0;
        const end = index === airline.points.length - 1;
        const name = start
          ? t("simulation.start")
          : end
            ? t("simulation.end")
            : "";
        entities.push(
          map.entities.add({
            position,
            point: {
              pixelSize: start || end ? 11 : 8,
              color: blue,
              outlineWidth: 2,
              outlineColor: Color.WHITE,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
            // 闭合航线的起终点重叠，分别把标签放在左右两侧。
            label: {
              ...labelStyle,
              text: `${name} ${index + 1}`.trim(),
              horizontalOrigin: start
                ? HorizontalOrigin.RIGHT
                : HorizontalOrigin.LEFT,
              pixelOffset: new Cartesian2(start ? -12 : 12, 0),
            },
          }),
        );
      });
      return () => {
        if (map.isDestroyed()) return;
        entities.forEach((entity) => map.entities.remove(entity));
        map.scene.requestRender();
      };
    },
    [airline, t, previewing],
  );

  useCesiumEffect(
    (map) => {
      if (following) return;
      locate(map, unit, airline);
      // CesiumMap 负责调整画布尺寸。这里在布局稳定后重新取景，避免航点移到窄屏之外。
      if (typeof ResizeObserver === "undefined") return;
      let timer: number;
      const observer = new ResizeObserver(() => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          if (!map.isDestroyed()) locate(map, unit, airline);
        }, 120);
      });
      observer.observe(map.scene.canvas);
      return () => {
        window.clearTimeout(timer);
        observer.disconnect();
      };
    },
    [unit, airline, following],
  );

  return (
    <>
      <Space.Compact className="absolute left-3 top-3 shadow">
        <Button
          icon={<FullscreenOutlined />}
          type={onFollowChange && !following ? "primary" : "default"}
          onClick={() => {
            // 从跟随退出时，等播放器释放相机坐标系，再由上面的副作用重新取景。
            if (following) onFollowChange?.(false);
            else locate(viewer, unit, airline);
          }}
        >
          {t("simulation.overview")}
        </Button>
        {onFollowChange && (
          <Button
            icon={<SendOutlined />}
            type={following ? "primary" : "default"}
            aria-pressed={following}
            onClick={() => onFollowChange(true)}
          >
            {t("simulation.follow")}
          </Button>
        )}
        {!onFollowChange && unit && (
          <Button
            title={t("simulation.focusUnit")}
            aria-label={t("simulation.focusUnit")}
            icon={<AimOutlined />}
            onClick={() => locate(viewer, unit, null)}
          />
        )}
        {!onFollowChange && airline && (
          <Button
            title={t("simulation.focusAirline")}
            aria-label={t("simulation.focusAirline")}
            icon={<NodeIndexOutlined />}
            onClick={() => locate(viewer, null, airline)}
          />
        )}
      </Space.Compact>
      <MapToolbar
        basemap={basemap}
        className="absolute right-3 top-3 z-10 items-start"
      />
    </>
  );
}
