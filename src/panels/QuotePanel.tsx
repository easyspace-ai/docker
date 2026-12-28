import React from 'react';
import { usePack } from './shared';
import { NumRow, SectionTitle, FieldNote } from '../ui/fields';
import { Input } from '../ui/input';
import { Button } from '../ui/button';
import { Kv } from './shared';
import { buildQuote, quoteTotals, type QuoteInput } from '../io/quote';
import { loadPrices, priceSheet, rememberPrice, round2, type PriceItem } from '../io/priceStore';
import { download } from '../io/project';

/** 报价单面板：BOM 单价录入（本机价格本）、计价参数、总价预览、导出 A4 报价单 */
export function QuotePanel(): React.ReactElement {
  const { doc, der, pd } = usePack();

  const [company, setCompany] = React.useState('');
  const [customer, setCustomer] = React.useState('');
  const [note, setNote] = React.useState('');
  const [qty, setQty] = React.useState(1);
  const [labor, setLabor] = React.useState(0);
  const [scrapRate, setScrapRate] = React.useState(3);
  const [marginRate, setMarginRate] = React.useState(25);
  const [taxRate, setTaxRate] = React.useState(0);
  const [validDays, setValidDays] = React.useState(15);

  const [prices, setPrices] = React.useState<PriceItem[]>(() => loadPrices());
  const [draft, setDraft] = React.useState<Record<string, string>>({});

  const rows = React.useMemo(() => priceSheet(der.bom, prices), [der.bom, prices]);

  const unitOf = (key: string, rowUnit: number): number => {
    const raw = draft[key];
    if (raw === undefined) return rowUnit;
    const v = Number(raw);
    return Number.isFinite(v) && v >= 0 ? v : rowUnit;
  };

  const model: QuoteInput = React.useMemo(() => {
    const lines = rows.map((r) => {
      const unit = round2(unitOf(r.key, r.unit));
      return {
        item: r.row.item,
        spec: r.row.spec,
        qty: r.row.qty,
        unit: r.row.unit,
        unitPrice: unit,
        amount: round2(unit * r.row.qty),
        pending: unit <= 0,
        vendor: r.vendor,
        lead: r.lead,
      };
    });
    const now = new Date();
    return {
      project: doc.name || '未命名项目',
      packName: pd.pack.name,
      at: now.toLocaleString('zh-CN', { hour12: false }),
      quoteNo: `PQ-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${String(
        Math.floor(Date.now() / 60000) % 1000,
      ).padStart(3, '0')}`,
      company,
      customer,
      validDays,
      qty,
      labor,
      scrapRate,
      marginRate,
      taxRate,
      note,
      lines,
      meta: {
        series: der.elec.series,
        parallel: der.elec.parallel,
        cellCount: der.elec.cellCount,
        voltage: der.elec.voltage,
        capacityAh: der.elec.capacityAh,
        energyKwh: der.elec.energyKwh,
        size: [der.size.x, der.size.y, der.size.z] as [number, number, number],
        weightKg: der.elec.weightKg,
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, doc.name, pd.pack.name, company, customer, note, qty, labor, scrapRate, marginRate, taxRate, validDays, der]);

  const totals = quoteTotals(model);

  const fillPrice = (key: string, raw: string): void => {
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0) return;
    const hit = prices.find((p) => p.key === key);
    const next = rememberPrice({ key, unit: v, vendor: hit?.vendor, lead: hit?.lead, at: Date.now() });
    setPrices(next);
    setDraft((d) => {
      const n = { ...d };
      delete n[key];
      return n;
    });
  };

  const doExport = (): void => {
    download(`${doc.name || 'pack'}-报价单.html`, buildQuote(model), 'text/html;charset=utf-8');
  };

  return (
    <div className="dp-panel">
      <SectionTitle>报价信息</SectionTitle>
      <div className="dp-rows">
        <Input placeholder="公司名" value={company} onChange={(e) => setCompany(e.target.value)} />
        <Input placeholder="客户" value={customer} onChange={(e) => setCustomer(e.target.value)} />
        <NumRow label="套数" value={qty} min={1} max={9999} unit="套" onChange={setQty} />
        <NumRow label="工时费" value={labor} min={0} step={50} unit="元/套" onChange={setLabor} />
        <NumRow label="损耗率" value={scrapRate} min={0} max={50} step={1} unit="%" onChange={setScrapRate} />
        <NumRow label="毛利率" value={marginRate} min={-100} max={200} step={1} unit="%" onChange={setMarginRate} />
        <NumRow label="税率" value={taxRate} min={0} max={30} step={1} unit="%" onChange={setTaxRate} />
        <NumRow label="有效期" value={validDays} min={1} max={365} unit="天" onChange={setValidDays} />
        <Input placeholder="备注（可选）" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>

      <SectionTitle>物料单价（本机价格本）</SectionTitle>
      <div className="dp-quote-rows">
        {rows.map((r) => {
          const unit = unitOf(r.key, r.unit);
          return (
            <div key={r.key} className="dp-quote-row">
              <div className="dp-quote-main">
                <b>{r.row.item}</b>
                <em>{r.row.spec}</em>
                <span>
                  {r.row.qty} {r.row.unit}
                </span>
              </div>
              <span className="dp-quote-price">
                <input
                  className="field-surface dp-field dp-quote-input"
                  inputMode="decimal"
                  placeholder="单价"
                  defaultValue={r.unit > 0 ? String(r.unit) : ''}
                  onChange={(e) => setDraft((d) => ({ ...d, [r.key]: e.target.value }))}
                  onBlur={(e) => fillPrice(r.key, e.target.value)}
                />
                <em>{unit <= 0 ? '待询价' : `¥${round2(unit * r.row.qty)}`}</em>
              </span>
            </div>
          );
        })}
      </div>

      <SectionTitle>计价预览</SectionTitle>
      <Kv
        items={[
          { k: '材料合计（单套）', v: `¥${totals.material.toFixed(2)}` },
          { k: `损耗 ${scrapRate}%`, v: `¥${totals.scrap.toFixed(2)}` },
          { k: '工时', v: `¥${totals.labor.toFixed(2)}` },
          { k: '单套成本', v: `¥${totals.cost.toFixed(2)}` },
          { k: `毛利 ${marginRate}%`, v: `¥${totals.margin.toFixed(2)}` },
          { k: '单套报价', v: `¥${totals.unitPrice.toFixed(2)}` },
          { k: `${qty} 套总价${taxRate > 0 ? '（含税）' : '（未税）'}`, v: `¥${totals.totalWithTax.toFixed(2)}` },
        ]}
      />
      {totals.pending > 0 ? (
        <FieldNote tone="warn">有 {totals.pending} 行未填单价（标「待询价」），合计按 0 计——补齐后再发客户。</FieldNote>
      ) : (
        <FieldNote>全部物料已填价，可直接导出报价单。</FieldNote>
      )}

      <div className="dp-row-actions">
        <Button variant="primary" size="sm" onClick={doExport}>
          导出报价单 HTML
        </Button>
      </div>
    </div>
  );
}
