import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { CandlestickChart, Database, Loader2, UploadCloud } from "lucide-react";
import Papa from "papaparse";
import { createClient } from "@supabase/supabase-js";
import {
  CandlestickSeries,
  CandlestickData,
  createChart,
  createSeriesMarkers,
  HistogramData,
  HistogramSeries,
  IChartApi,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  LineSeries,
  LineData,
  Time,
} from "lightweight-charts";
import "./styles.css";

type MarketKind = "nikkei" | "topix" | "stock";

type PriceRow = {
  id?: number;
  symbol: string;
  name: string;
  market_kind: MarketKind;
  trade_date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
};

type EnrichedRow = PriceRow & {
  ema5: number | null;
  ema20: number | null;
  ema40: number | null;
  divergence20: number | null;
  signal: "buy" | "sell" | null;
};

type UploadTarget = {
  label: string;
  symbol?: string;
  name?: string;
  marketKind: MarketKind;
  multiple?: boolean;
};

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

const supabase =
  SUPABASE_URL && SUPABASE_ANON_KEY
    ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
    : null;

const uploadTargets: UploadTarget[] = [
  { label: "日経平均", symbol: "NIKKEI", name: "日経平均", marketKind: "nikkei" },
  { label: "TOPIX", symbol: "TOPIX", name: "TOPIX", marketKind: "topix" },
  { label: "個別銘柄", marketKind: "stock", multiple: true },
];

const sixMonthsAgo = () => {
  const date = new Date();
  date.setMonth(date.getMonth() - 6);
  return date.toISOString().slice(0, 10);
};

const parseNumber = (value: unknown) => {
  if (value === null || value === undefined) return null;
  const cleaned = String(value).replace(/,/g, "").replace(/"/g, "").trim();
  if (!cleaned || cleaned === "--") return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
};

const getStockSymbolFromFile = (fileName: string) => {
  const match = fileName.match(/\(([^)]+)\)/);
  return match?.[1]?.trim() || fileName.replace(/\.[^.]+$/, "");
};

const resolveUploadTarget = (file: File, target: UploadTarget): Required<Omit<UploadTarget, "multiple">> => {
  if (target.marketKind === "stock") {
    const symbol = getStockSymbolFromFile(file.name);
    return { label: target.label, symbol, name: symbol, marketKind: target.marketKind };
  }

  return {
    label: target.label,
    symbol: target.symbol ?? target.label,
    name: target.name ?? target.label,
    marketKind: target.marketKind,
  };
};

const parseCsv = (file: File, target: Required<Omit<UploadTarget, "multiple">>) =>
  new Promise<PriceRow[]>((resolve, reject) => {
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: true,
      complete: (result) => {
        const rows = result.data
          .map((row) => {
            const normalized = Object.fromEntries(
              Object.entries(row).map(([key, value]) => [key.replace(/^\uFEFF/, ""), value]),
            );
            const dateText = normalized["日付"]?.replaceAll("/", "-");
            const open = parseNumber(normalized["始値"]);
            const high = parseNumber(normalized["高値"]);
            const low = parseNumber(normalized["安値"]);
            const close = parseNumber(normalized["終値"]);
            const volume = parseNumber(normalized["出来高"]);

            if (!dateText || open === null || high === null || low === null || close === null) {
              return null;
            }

            return {
              symbol: target.symbol,
              name: target.name,
              market_kind: target.marketKind,
              trade_date: dateText,
              open,
              high,
              low,
              close,
              volume,
            };
          })
          .filter((row): row is PriceRow => row !== null);

        resolve(rows);
      },
      error: reject,
    });
  });

const calculateEma = (rows: PriceRow[], period: number) => {
  const multiplier = 2 / (period + 1);
  let ema: number | null = null;

  return rows.map((row, index) => {
    if (index === period - 1) {
      const seed = rows.slice(0, period).reduce((sum, item) => sum + item.close, 0) / period;
      ema = seed;
      return seed;
    }

    if (index >= period && ema !== null) {
      ema = (row.close - ema) * multiplier + ema;
      return ema;
    }

    return null;
  });
};

const enrichRows = (rows: PriceRow[]): EnrichedRow[] => {
  const sorted = [...rows].sort((a, b) => a.trade_date.localeCompare(b.trade_date));
  const ema5 = calculateEma(sorted, 5);
  const ema20 = calculateEma(sorted, 20);
  const ema40 = calculateEma(sorted, 40);

  return sorted.map((row, index) => {
    const divergence20 = ema20[index] ? ((row.close - ema20[index]!) / ema20[index]!) * 100 : null;
    const previous = sorted[index - 1];
    const previousEma20 = ema20[index - 1];
    const previousDivergence =
      previous && previousEma20 ? ((previous.close - previousEma20) / previousEma20) * 100 : null;
    const slope20 = ema20[index] && previousEma20 ? ema20[index]! - previousEma20 : null;
    let signal: "buy" | "sell" | null = null;

    if (
      divergence20 !== null &&
      previousDivergence !== null &&
      slope20 !== null &&
      previousDivergence < 0 &&
      divergence20 >= 0 &&
      slope20 >= 0
    ) {
      signal = "buy";
    }

    if (
      divergence20 !== null &&
      previousDivergence !== null &&
      slope20 !== null &&
      previousDivergence > 0 &&
      divergence20 <= 0 &&
      slope20 <= 0
    ) {
      signal = "sell";
    }

    return {
      ...row,
      ema5: ema5[index],
      ema20: ema20[index],
      ema40: ema40[index],
      divergence20,
      signal,
    };
  });
};

const useResizeObserver = (callback: () => void) => {
  useEffect(() => {
    window.addEventListener("resize", callback);
    return () => window.removeEventListener("resize", callback);
  }, [callback]);
};

function StockChart({ title, rows, showIndicators }: { title: string; rows: PriceRow[]; showIndicators: boolean }) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const chartRef = React.useRef<IChartApi | null>(null);
  const candleSeriesRef = React.useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = React.useRef<ISeriesApi<"Histogram"> | null>(null);
  const lineSeriesRef = React.useRef<ISeriesApi<"Line">[]>([]);
  const markersRef = React.useRef<ISeriesMarkersPluginApi<Time> | null>(null);

  const enrichedRows = useMemo(() => enrichRows(rows), [rows]);
  const visibleRows = useMemo(() => {
    const threshold = sixMonthsAgo();
    return enrichedRows.filter((row) => row.trade_date >= threshold);
  }, [enrichedRows]);

  const resize = useCallback(() => {
    if (!containerRef.current || !chartRef.current) return;
    chartRef.current.applyOptions({ width: containerRef.current.clientWidth });
  }, []);

  useResizeObserver(resize);

  useEffect(() => {
    if (!containerRef.current) return;

    const chart = createChart(containerRef.current, {
      width: containerRef.current.clientWidth,
      height: 360,
      layout: {
        background: { color: "#ffffff" },
        textColor: "#243042",
        fontFamily: "'Inter', 'Noto Sans JP', system-ui, sans-serif",
      },
      grid: {
        vertLines: { color: "#eef1f5" },
        horzLines: { color: "#eef1f5" },
      },
      rightPriceScale: { borderColor: "#d7dde5" },
      timeScale: { borderColor: "#d7dde5" },
      crosshair: { mode: 1 },
    });
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#d93636",
      wickUpColor: "#d93636",
      borderUpColor: "#d93636",
      downColor: "#16834a",
      wickDownColor: "#16834a",
      borderDownColor: "#16834a",
    });
    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
      color: "#d7dde5",
    });
    chart.priceScale("volume").applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });
    const markers = createSeriesMarkers(candleSeries, []);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    markersRef.current = markers;

    return () => chart.remove();
  }, []);

  useEffect(() => {
    if (!chartRef.current || !candleSeriesRef.current || !volumeSeriesRef.current) return;

    lineSeriesRef.current.forEach((series) => chartRef.current?.removeSeries(series));
    lineSeriesRef.current = [];

    const candleData: CandlestickData[] = visibleRows.map((row) => ({
      time: row.trade_date as Time,
      open: row.open,
      high: row.high,
      low: row.low,
      close: row.close,
    }));
    const volumeData: HistogramData[] = visibleRows.map((row) => ({
      time: row.trade_date as Time,
      value: row.volume ?? 0,
      color: row.close >= row.open ? "rgba(217, 54, 54, 0.22)" : "rgba(22, 131, 74, 0.22)",
    }));

    candleSeriesRef.current.setData(candleData);
    volumeSeriesRef.current.setData(volumeData);

    if (showIndicators) {
      const indicators: Array<[keyof EnrichedRow, string]> = [
        ["ema5", "#f59e0b"],
        ["ema20", "#2563eb"],
        ["ema40", "#6d28d9"],
      ];

      indicators.forEach(([key, color]) => {
        const series = chartRef.current!.addSeries(LineSeries, { color, lineWidth: 2 });
        series.setData(
          visibleRows
            .filter((row) => row[key] !== null)
            .map((row) => ({ time: row.trade_date as Time, value: row[key] as number }) as LineData),
        );
        lineSeriesRef.current.push(series);
      });

      markersRef.current?.setMarkers(
        visibleRows
          .filter((row) => row.signal)
          .map((row) => ({
            time: row.trade_date as Time,
            position: row.signal === "buy" ? "belowBar" : "aboveBar",
            color: row.signal === "buy" ? "#d93636" : "#16834a",
            shape: row.signal === "buy" ? "arrowUp" : "arrowDown",
            text: row.signal === "buy" ? "買い" : "売り",
          })),
      );
    } else {
      markersRef.current?.setMarkers([]);
    }

    chartRef.current.timeScale().fitContent();
  }, [showIndicators, visibleRows]);

  const latest = visibleRows.at(-1);

  return (
    <section className="chart-panel">
      <div className="chart-heading">
        <div>
          <h2>{title}</h2>
          <p>{visibleRows.length ? `${visibleRows[0].trade_date} - ${visibleRows.at(-1)?.trade_date}` : "データなし"}</p>
        </div>
        {latest?.divergence20 !== null && latest?.divergence20 !== undefined ? (
          <span className={latest.divergence20 >= 0 ? "metric positive" : "metric negative"}>
            20EMA乖離 {latest.divergence20.toFixed(2)}%
          </span>
        ) : null}
      </div>
      <div className="chart" ref={containerRef} />
      {showIndicators ? (
        <div className="legend">
          <span><b className="ema ema5" />5EMA</span>
          <span><b className="ema ema20" />20EMA</span>
          <span><b className="ema ema40" />40EMA</span>
        </div>
      ) : null}
    </section>
  );
}

function App() {
  const [rows, setRows] = useState<PriceRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("Supabase未接続");

  const groupedRows = useMemo(() => {
    return rows.reduce<Record<string, PriceRow[]>>((acc, row) => {
      acc[row.symbol] = [...(acc[row.symbol] ?? []), row];
      return acc;
    }, {});
  }, [rows]);

  const loadRows = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    const { data, error } = await supabase
      .from("daily_prices")
      .select("*")
      .order("trade_date", { ascending: true });
    setLoading(false);

    if (error) {
      setMessage(`読み込みエラー: ${error.message}`);
      return;
    }

    setRows(data ?? []);
    setMessage(`${data?.length ?? 0}件を読み込みました`);
  }, []);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  const uploadFiles = async (files: File[], target: UploadTarget) => {
    if (!supabase) {
      setMessage(".envにSupabase接続情報を設定してください");
      return;
    }

    setLoading(true);
    const parsedRowGroups = await Promise.all(
      files.map((file) => parseCsv(file, resolveUploadTarget(file, target))),
    );
    const parsedRows = parsedRowGroups.flat();
    const uniqueRows = Array.from(
      new Map(parsedRows.map((row) => [`${row.symbol}:${row.trade_date}`, row])).values(),
    );
    const { error } = await supabase.from("daily_prices").upsert(uniqueRows, {
      onConflict: "symbol,trade_date",
      ignoreDuplicates: true,
    });

    if (error) {
      setLoading(false);
      setMessage(`アップロードエラー: ${error.message}`);
      return;
    }

    await loadRows();
    setMessage(`${target.label}: ${uniqueRows.length}件を送信しました。重複はSupabase側でスキップされます`);
  };

  const indexCharts = [
    { title: "日経平均", symbol: "NIKKEI" },
    { title: "TOPIX", symbol: "TOPIX" },
  ];
  const stockCharts = Object.entries(groupedRows)
    .filter(([, items]) => items[0]?.market_kind === "stock")
    .map(([symbol, items]) => ({ title: `個別銘柄 ${symbol}`, symbol, items }));

  return (
    <main>
      <header className="topbar">
        <div>
          <p className="eyebrow">Daily Market Dashboard</p>
          <h1>株価ローソクチャート</h1>
        </div>
        <div className="status">
          {loading ? <Loader2 className="spin" size={18} /> : <Database size={18} />}
          <span>{message}</span>
        </div>
      </header>

      <section className="upload-area">
        {uploadTargets.map((target) => (
          <label className="upload-box" key={target.label}>
            <UploadCloud size={22} />
            <span>{target.label}</span>
            <input
              accept=".csv,text/csv"
              multiple={target.multiple}
              type="file"
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                if (files.length) void uploadFiles(files, target);
                event.currentTarget.value = "";
              }}
            />
          </label>
        ))}
      </section>

      <section className="chart-grid">
        {indexCharts.map((chart) => (
          <StockChart
            key={chart.symbol}
            title={chart.title}
            rows={groupedRows[chart.symbol] ?? []}
            showIndicators={false}
          />
        ))}
      </section>

      <section className="chart-grid">
        {stockCharts.length ? (
          stockCharts.map((chart) => (
            <StockChart key={chart.symbol} title={chart.title} rows={chart.items} showIndicators />
          ))
        ) : (
          <div className="empty-state">
            <CandlestickChart size={28} />
            <span>個別銘柄データをアップロードすると表示されます</span>
          </div>
        )}
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
