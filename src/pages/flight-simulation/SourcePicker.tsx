import { useEffect, useRef, useState } from "react";
import { Button, Input, Pagination, Spin } from "antd";
import {
  CheckCircleFilled,
  ReloadOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { getAirlineDetail, getAirlineList } from "@/api/airlineManagement";
import { getKeyUnitDetail, getKeyUnitList } from "@/api/keyUnitManagement";
import type { KeyUnitRecord } from "../system-management/key-unit-management/types";
import { checkUnit, prepareAirline, type AirlinePreview } from "./preview";

/** 两种选择器共用搜索和分页，kind 决定请求接口和返回的详情类型。 */
type PickerProps =
  | {
      /** unit 表示重点单位。 */
      kind: "unit";
      /** 清空、换选和出错时先撤下旧单位。 */
      onChange: (value: KeyUnitRecord | null) => void;
    }
  | {
      /** airline 表示已保存航线。 */
      kind: "airline";
      /** 航线通过检查才交给地图，null 表示清除计划线。 */
      onChange: (value: AirlinePreview | null) => void;
    };

/** 列表只使用两个接口共有的摘要字段。 */
interface Summary {
  /** 完整编号用于请求，前八位辅助辨认同名记录。 */
  id: string;
  /** 业务名称，可以重复。 */
  name: string;
  /** 最近保存时间，由后端按北京时间返回。 */
  updatedAt: string;
}

const pageSize = 3;

export function SourcePicker(props: PickerProps) {
  const { kind } = props;
  const { t } = useTranslation();
  const label = t(`simulation.${kind}`);
  const [query, setQuery] = useState({ name: "", page: 1 });
  const [items, setItems] = useState<Summary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [selected, setSelected] = useState<Summary | null>(null);
  const [pending, setPending] = useState(false);
  const [detailError, setDetailError] = useState("");
  const detailRequest = useRef<AbortController | null>(null);

  // 搜索或翻页只更新候选项，已经加载的预览继续保留。
  function search(name: string, page = 1) {
    setLoading(true);
    setListError("");
    setQuery({ name, page });
  }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(
      async () => {
        try {
          const params = {
            name: query.name.trim(),
            page: query.page,
            pageSize,
          };
          const result =
            kind === "unit"
              ? await getKeyUnitList(params, signal)
              : await getAirlineList(params, signal);
          if (signal.aborted) return;
          // 别处删除了最后一页的记录时，退回仍然有效的页码。
          const lastPage = Math.max(1, Math.ceil(result.total / pageSize));
          if (query.page > lastPage) {
            search(query.name, lastPage);
            return;
          }
          setItems(result.list);
          setTotal(result.total);
        } catch (error) {
          if (!signal.aborted)
            setListError(
              error instanceof Error ? error.message : t("simulation.failed"),
            );
        } finally {
          if (!signal.aborted) setLoading(false);
        }
      },
      query.name ? 250 : 0,
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [kind, query, t]);

  useEffect(() => () => detailRequest.current?.abort(), []);

  async function select(item: Summary | null) {
    detailRequest.current?.abort();
    props.onChange(null);
    setSelected(item);
    setDetailError("");
    setPending(Boolean(item));
    if (!item) return;

    const controller = new AbortController();
    detailRequest.current = controller;
    const { signal } = controller;
    try {
      // 即使服务端已发出旧响应，换选后也不允许它覆盖新选择。
      if (props.kind === "unit") {
        const unit = await getKeyUnitDetail(item.id, signal);
        if (signal.aborted) return;
        if (unit.id !== item.id) throw new Error(t("simulation.invalid"));
        checkUnit(unit);
        props.onChange(unit);
      } else {
        const airline = await getAirlineDetail(item.id, signal);
        if (signal.aborted) return;
        if (airline.id !== item.id) throw new Error(t("simulation.invalid"));
        props.onChange(prepareAirline(airline));
      }
    } catch (error) {
      if (!signal.aborted)
        setDetailError(
          error instanceof Error ? error.message : t("simulation.failed"),
        );
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }

  return (
    <section aria-label={label} className="flight-picker">
      <header className="flex items-center gap-1">
        <h3 className="mr-auto font-semibold">{label}</h3>
        {selected && (
          <Button size="small" type="link" onClick={() => select(null)}>
            {t("simulation.clear")}
          </Button>
        )}
        <Button
          size="small"
          type="text"
          title={t("simulation.reload")}
          aria-label={t("simulation.reload") + label}
          icon={<ReloadOutlined />}
          onClick={() => {
            search(query.name, query.page);
            if (selected) void select(selected);
          }}
        />
      </header>
      <Input
        prefix={<SearchOutlined />}
        allowClear
        aria-label={label + " " + t("simulation.search")}
        placeholder={t("simulation.search")}
        value={query.name}
        maxLength={100}
        onChange={(event) => search(event.target.value)}
      />
      {loading ? (
        <Spin className="my-4 block" />
      ) : listError ? (
        <div role="alert">
          {listError}{" "}
          <Button size="small" onClick={() => search(query.name, query.page)}>
            {t("simulation.retry")}
          </Button>
        </div>
      ) : !items.length ? (
        <div className="py-3 text-center text-sm">
          {query.name.trim() ? t("simulation.noMatch") : t("simulation.empty")}{" "}
          ·{" "}
          <Link
            to={
              kind === "unit"
                ? "/system-management/key-unit-management"
                : "/system-management/airline-management"
            }
          >
            {t("simulation.manage")}
          </Link>
        </div>
      ) : (
        <>
          {items.map((item) => (
            <button
              type="button"
              key={item.id}
              className="flight-choice"
              aria-pressed={selected?.id === item.id}
              onClick={() => select(item)}
            >
              <span className="flex items-center gap-1">
                <span className="mr-auto truncate" title={item.name}>
                  {item.name}
                </span>
                {selected?.id === item.id && <CheckCircleFilled />}
              </span>
              <small>
                {item.updatedAt} · #{item.id.slice(0, 8)}
              </small>
            </button>
          ))}
          <Pagination
            align="center"
            size="small"
            simple={{ readOnly: true }}
            hideOnSinglePage
            showSizeChanger={false}
            pageSize={pageSize}
            current={query.page}
            total={total}
            onChange={(page) => search(query.name, page)}
          />
        </>
      )}
      {pending && <span role="status">{t("simulation.loading")}</span>}
      {detailError && (
        <div role="alert">
          {selected?.name} · {detailError}{" "}
          <Button size="small" onClick={() => select(selected)}>
            {t("simulation.retry")}
          </Button>
        </div>
      )}
    </section>
  );
}
