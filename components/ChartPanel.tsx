'use client';

import React, { useState, useMemo } from 'react';
import Plot from 'react-plotly.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Plus, Minus } from "lucide-react";

type ChartType = 'bar' | 'line' | 'scatter' | 'pie';

interface ChartPanelProps {
  data: Record<string, any>[];
}

function isNumericColumn(data: Record<string, any>[], key: string): boolean {
  return data.every(row => row[key] === null || row[key] === undefined || !isNaN(Number(row[key])));
}

export default function ChartPanel({ data }: ChartPanelProps) {
  const columns = useMemo(() => Object.keys(data[0] ?? {}), [data]);
  const numericColumns = useMemo(() => columns.filter(c => isNumericColumn(data, c)), [data, columns]);

  const [chartType, setChartType] = useState<ChartType>('bar');
  const [xAxis, setXAxis] = useState<string>(columns[0] ?? '');
  const [yAxes, setYAxes] = useState<string[]>([numericColumns[0] ?? columns[1] ?? '']);

  const addYAxis = () => {
    const unused = numericColumns.find(c => !yAxes.includes(c));
    if (unused) setYAxes(prev => [...prev, unused]);
  };

  const removeYAxis = (index: number) => {
    setYAxes(prev => prev.filter((_, i) => i !== index));
  };

  const updateYAxis = (index: number, value: string) => {
    setYAxes(prev => prev.map((v, i) => (i === index ? value : v)));
  };

  const traces = useMemo(() => {
    if (chartType === 'pie') {
      const yCol = yAxes[0];
      return [{
        type: 'pie' as const,
        labels: data.map(row => String(row[xAxis] ?? '')),
        values: data.map(row => Number(row[yCol] ?? 0)),
        name: yCol,
      }];
    }

    return yAxes.filter(Boolean).map(yCol => ({
      type: chartType as 'bar' | 'line' | 'scatter',
      x: data.map(row => row[xAxis]),
      y: data.map(row => Number(row[yCol] ?? 0)),
      name: yCol,
      mode: chartType === 'scatter' ? ('markers' as const) : undefined,
    }));
  }, [data, chartType, xAxis, yAxes]);

  const layout = useMemo(() => ({
    autosize: true,
    margin: { l: 50, r: 20, t: 20, b: 60 },
    xaxis: chartType !== 'pie' ? { title: { text: xAxis } } : undefined,
    yaxis: chartType !== 'pie' ? { title: { text: yAxes.join(' / ') } } : undefined,
    legend: { orientation: 'h' as const, y: -0.2 },
  }), [chartType, xAxis, yAxes]);

  return (
    <div className="flex flex-col h-full">
      <div className="flex flex-wrap gap-4 p-3 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800">
        <div className="flex items-center gap-2">
          <Label className="text-sm whitespace-nowrap">Chart type</Label>
          <Select value={chartType} onValueChange={v => setChartType(v as ChartType)}>
            <SelectTrigger className="h-8 w-[110px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="bar">Bar</SelectItem>
              <SelectItem value="line">Line</SelectItem>
              <SelectItem value="scatter">Scatter</SelectItem>
              <SelectItem value="pie">Pie</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2">
          <Label className="text-sm whitespace-nowrap">X axis</Label>
          <Select value={xAxis} onValueChange={setXAxis}>
            <SelectTrigger className="h-8 w-[140px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {columns.map(c => (
                <SelectItem key={c} value={c}>{c}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Label className="text-sm whitespace-nowrap">Y axis</Label>
          {yAxes.map((y, i) => (
            <div key={i} className="flex items-center gap-1">
              <Select value={y} onValueChange={v => updateYAxis(i, v)}>
                <SelectTrigger className="h-8 w-[140px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(numericColumns.length > 0 ? numericColumns : columns).map(c => (
                    <SelectItem key={c} value={c}>{c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {yAxes.length > 1 && chartType !== 'pie' && (
                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => removeYAxis(i)}>
                  <Minus className="h-3 w-3" />
                </Button>
              )}
            </div>
          ))}
          {chartType !== 'pie' && yAxes.length < numericColumns.length && (
            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={addYAxis}>
              <Plus className="h-3 w-3" />
            </Button>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 p-2">
        <Plot
          data={traces as any}
          layout={layout as any}
          config={{ responsive: true, displaylogo: false }}
          style={{ width: '100%', height: '100%' }}
          useResizeHandler
        />
      </div>
    </div>
  );
}
