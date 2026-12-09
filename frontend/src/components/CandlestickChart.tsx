import { useEffect, useRef } from 'react';
import {
  createChart,
  ColorType,
  CandlestickSeries,
  LineSeries,
  HistogramSeries,
  createSeriesMarkers,
} from 'lightweight-charts';
import type {
  IChartApi,
  ISeriesApi,
  CandlestickData,
  HistogramData,
  LineData,
  Time,
  SeriesMarker,
  IPriceLine,
} from 'lightweight-charts';
import type { Candle, OrderItem, PositionItem } from '../types';

interface Props {
  symbol: string;
  candles: Candle[];
  orders?: OrderItem[];
  activePosition?: PositionItem;
  interval?: string;
  showEmas?: boolean;
  showVol?: boolean;
  showRsi?: boolean;
}

// Indian Standard Time (IST) offset in seconds (+05:30 = 19800)
const IST_OFFSET_SECONDS = 19800;

function computeEmaSeries(data: CandlestickData<Time>[], period: number): LineData<Time>[] {
  if (data.length === 0) return [];
  const k = 2 / (period + 1);
  let ema = data[0].close;
  return data.map((bar, idx) => {
    ema = idx === 0 ? bar.close : bar.close * k + ema * (1 - k);
    return { time: bar.time, value: Number(ema.toFixed(2)) };
  });
}

function computeRsiSeries(data: CandlestickData<Time>[], period = 14): LineData<Time>[] {
  if (data.length <= period) return [];
  const result: LineData<Time>[] = [];
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = data[i].close - data[i - 1].close;
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  const firstRs = avgLoss === 0 ? 100 : avgGain / avgLoss;
  result.push({
    time: data[period].time,
    value: Number((100 - 100 / (1 + firstRs)).toFixed(2)),
  });

  for (let i = period + 1; i < data.length; i++) {
    const diff = data[i].close - data[i - 1].close;
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
    result.push({
      time: data[i].time,
      value: Number((100 - 100 / (1 + rs)).toFixed(2)),
    });
  }
  return result;
}

export const CandlestickChart: React.FC<Props> = ({
  symbol,
  candles,
  orders = [],
  activePosition,
  interval = '5m',
  showEmas = true,
  showVol = true,
  showRsi = false,
}) => {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const ema9Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const ema21Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const ema50Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const volRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const rsiRef = useRef<ISeriesApi<'Line'> | null>(null);
  const markersPluginRef = useRef<ReturnType<typeof createSeriesMarkers<Time>> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);

  useEffect(() => {
    if (!chartContainerRef.current) return;

    const chart = createChart(chartContainerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: '#0b111e' },
        textColor: '#94a3b8',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: '#131d2e' },
        horzLines: { color: '#131d2e' },
      },
      crosshair: {
        vertLine: { color: '#38bdf8', labelBackgroundColor: '#0f172a' },
        horzLine: { color: '#38bdf8', labelBackgroundColor: '#0f172a' },
      },
      width: chartContainerRef.current.clientWidth,
      height: 410,
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: (time: number) => {
          const date = new Date(time * 1000);
          return date.toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
            timeZone: 'UTC',
          });
        },
      },
      localization: {
        timeFormatter: (time: number) => {
          const date = new Date(time * 1000);
          return date.toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
            timeZone: 'UTC',
          });
        },
      },
    });

    const candlestickSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#ef4444',
      borderVisible: false,
      wickUpColor: '#10b981',
      wickDownColor: '#ef4444',
      priceFormat: {
        type: 'custom',
        formatter: (price: number) => `₹${price.toFixed(2)}`,
      },
    });

    const ema9Series = chart.addSeries(LineSeries, {
      color: '#38bdf8',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const ema21Series = chart.addSeries(LineSeries, {
      color: '#f59e0b',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const ema50Series = chart.addSeries(LineSeries, {
      color: '#a78bfa',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'vol',
      priceLineVisible: false,
      lastValueVisible: false,
    });
    chart.priceScale('vol').applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    const rsiSeries = chart.addSeries(LineSeries, {
      color: '#f472b6',
      lineWidth: 2,
      priceScaleId: 'rsi',
      priceLineVisible: false,
      lastValueVisible: true,
      priceFormat: {
        type: 'custom',
        formatter: (p: number) => p.toFixed(1),
      },
    });
    chart.priceScale('rsi').applyOptions({
      scaleMargins: { top: 0.72, bottom: 0.02 },
    });

    chartRef.current = chart;
    seriesRef.current = candlestickSeries;
    ema9Ref.current = ema9Series;
    ema21Ref.current = ema21Series;
    ema50Ref.current = ema50Series;
    volRef.current = volSeries;
    rsiRef.current = rsiSeries;
    markersPluginRef.current = createSeriesMarkers(candlestickSeries, []);

    const handleResize = () => {
      if (chartContainerRef.current && chartRef.current) {
        chartRef.current.applyOptions({ width: chartContainerRef.current.clientWidth });
      }
    };

    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      chart.remove();
    };
  }, []);

  useEffect(() => {
    if (!seriesRef.current || candles.length === 0) return;

    const rawMapped = candles.map((c) => {
      const utcSeconds = Math.floor(new Date(c.close_time).getTime() / 1000);
      return {
        time: (utcSeconds + IST_OFFSET_SECONDS) as Time,
        open: parseFloat(c.open),
        high: parseFloat(c.high),
        low: parseFloat(c.low),
        close: parseFloat(c.close),
        volume: Number(c.volume || 0),
      };
    });

    rawMapped.sort((a, b) => Number(a.time) - Number(b.time));
    const uniqueData: CandlestickData<Time>[] = [];
    const uniqueVol: HistogramData<Time>[] = [];
    for (const item of rawMapped) {
      if (uniqueData.length === 0 || uniqueData[uniqueData.length - 1].time !== item.time) {
        uniqueData.push({
          time: item.time,
          open: item.open,
          high: item.high,
          low: item.low,
          close: item.close,
        });
        uniqueVol.push({
          time: item.time,
          value: item.volume,
          color: item.close >= item.open ? 'rgba(16,185,129,0.28)' : 'rgba(244,63,94,0.28)',
        });
      }
    }

    try {
      seriesRef.current.setData(uniqueData);

      if (showEmas) {
        ema9Ref.current?.setData(computeEmaSeries(uniqueData, 9));
        ema21Ref.current?.setData(computeEmaSeries(uniqueData, 21));
        ema50Ref.current?.setData(computeEmaSeries(uniqueData, 50));
      } else {
        ema9Ref.current?.setData([]);
        ema21Ref.current?.setData([]);
        ema50Ref.current?.setData([]);
      }

      volRef.current?.setData(showVol ? uniqueVol : []);
      rsiRef.current?.setData(showRsi ? computeRsiSeries(uniqueData, 14) : []);

      chartRef.current?.timeScale().fitContent();

      for (const pl of priceLinesRef.current) {
        seriesRef.current.removePriceLine(pl);
      }
      priceLinesRef.current = [];

      if (activePosition && parseFloat(activePosition.quantity) > 0) {
        const entry = parseFloat(activePosition.average_entry_price);
        if (!Number.isNaN(entry) && entry > 0) {
          priceLinesRef.current.push(
            seriesRef.current.createPriceLine({
              price: entry,
              color: '#38bdf8',
              lineWidth: 1,
              lineStyle: 2,
              axisLabelVisible: true,
              title: 'ENTRY',
            }),
          );
        }
        const slRaw = activePosition.trailing_stop_price || activePosition.stop_loss_price;
        if (slRaw) {
          const sl = parseFloat(slRaw);
          if (!Number.isNaN(sl) && sl > 0) {
            priceLinesRef.current.push(
              seriesRef.current.createPriceLine({
                price: sl,
                color: '#f43f5e',
                lineWidth: 1,
                lineStyle: 2,
                axisLabelVisible: true,
                title: 'SL',
              }),
            );
          }
        }
        if (activePosition.take_profit_price) {
          const tp = parseFloat(activePosition.take_profit_price);
          if (!Number.isNaN(tp) && tp > 0) {
            priceLinesRef.current.push(
              seriesRef.current.createPriceLine({
                price: tp,
                color: '#10b981',
                lineWidth: 1,
                lineStyle: 2,
                axisLabelVisible: true,
                title: 'TP',
              }),
            );
          }
        }
      }

      if (markersPluginRef.current && orders.length > 0 && uniqueData.length > 0) {
        const markers: SeriesMarker<Time>[] = [];
        const symbolOrders = orders
          .filter((o) => o.symbol === symbol && o.status === 'FILLED' && o.average_fill_price)
          .slice(-10);

        for (const ord of symbolOrders) {
          const ordUtcSeconds = Math.floor(new Date(ord.created_at).getTime() / 1000);
          const ordIstSeconds = ordUtcSeconds + IST_OFFSET_SECONDS;

          let closestCandleTime = uniqueData[0].time;
          let minDiff = Math.abs(Number(uniqueData[0].time) - ordIstSeconds);

          for (const cd of uniqueData) {
            const diff = Math.abs(Number(cd.time) - ordIstSeconds);
            if (diff < minDiff) {
              minDiff = diff;
              closestCandleTime = cd.time;
            }
          }

          const isBuy = ord.side === 'BUY';
          markers.push({
            time: closestCandleTime,
            position: isBuy ? 'belowBar' : 'aboveBar',
            color: isBuy ? '#10b981' : '#ef4444',
            shape: isBuy ? 'arrowUp' : 'arrowDown',
            text: `${ord.side} ${parseFloat(ord.filled_quantity).toFixed(0)} @ ₹${parseFloat(ord.average_fill_price || '0').toFixed(1)}`,
          });
        }

        markers.sort((a, b) => Number(a.time) - Number(b.time));
        markersPluginRef.current.setMarkers(markers);
      }
    } catch (e) {
      console.error('Failed to set candle data or markers:', e);
    }
  }, [candles, orders, symbol, activePosition, showEmas, showVol, showRsi]);

  return (
    <div className="relative w-full">
      <div
        ref={chartContainerRef}
        className="w-full rounded-xl overflow-hidden border border-slate-800/90 shadow-inner"
      />
      <div className="absolute top-3 left-3 bg-slate-950/85 backdrop-blur-md px-3 py-1.5 rounded-lg border border-slate-800 text-xs font-mono flex items-center space-x-2.5 shadow-lg">
        <span className="font-bold text-slate-100">{symbol}</span>
        <span className="text-slate-600">|</span>
        <span className="text-slate-300 font-medium">{interval} Live</span>
        <span className="text-slate-600">|</span>
        <span className="text-sky-400 font-semibold">IST</span>
        {activePosition && parseFloat(activePosition.quantity) > 0 && (
          <>
            <span className="text-slate-600">|</span>
            <span className="text-emerald-300 font-semibold bg-emerald-500/15 px-2 py-0.5 rounded border border-emerald-500/30">
              Long {parseFloat(activePosition.quantity).toFixed(0)} @ ₹
              {parseFloat(activePosition.average_entry_price).toFixed(2)}
            </span>
          </>
        )}
      </div>
      <div className="absolute top-3 right-3 flex items-center space-x-2.5 text-[11px] font-mono bg-slate-950/85 backdrop-blur-md px-3 py-1 rounded-lg border border-slate-800 shadow-lg">
        {showEmas && (
          <>
            <span className="text-sky-400">EMA9</span>
            <span className="text-amber-400">EMA21</span>
            <span className="text-violet-400">EMA50</span>
          </>
        )}
        {showRsi && <span className="text-pink-400">RSI14</span>}
        {(showEmas || showRsi) && <span className="text-slate-700">|</span>}
        <span className="flex items-center gap-1 text-emerald-400 font-semibold">
          <span className="h-2 w-2 rounded-full bg-emerald-400" /> BUY
        </span>
        <span className="flex items-center gap-1 text-rose-400 font-semibold">
          <span className="h-2 w-2 rounded-full bg-rose-400" /> SELL
        </span>
      </div>
    </div>
  );
};
