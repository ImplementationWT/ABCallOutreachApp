'use client';
/* Properties > Data loads: drop a property file (.csv or .xlsx), see what would happen, download the
 * rows it skips and the rows it loads, and confirm. Only MongoDB is written; nothing goes to monday.
 * The file is checked on the server (POST /api/data-loads); nothing is written until "Confirm load". */
import { useCallback, useEffect, useRef, useState } from 'react';
import { LIMITS, ZONE_NAMES, templateCsv, toCsv } from '@/lib/import/columns';
import type { LoadDoc, LoadResult } from '@/lib/db/data-loads';
import { fmtDT } from '@/lib/domain';
import { can } from '@/lib/state/auth';
import { loadState } from '@/lib/state/persist';
import { denied } from '@/lib/state/actions';
import { toast } from '@/lib/state/store';
import { Icon, KPI_GRID, P2Tag, PageHeader, Pill, paged } from '@/components/ui';

const ROW = 'grid-cols-[150px_minmax(0,1fr)_80px_130px_130px_80px_110px]';

function save(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const base = (file: string) => file.replace(/\.[^.]+$/, '');

/** The rows the load leaves out, as the file had them plus why (so they can be fixed and loaded again). */
export const skippedCsv = (r: LoadResult) => toCsv([[...r.header, 'line', 'reason'], ...r.skipped.map(x => [...x.cells, String(x.line), x.why])]);
/** The rows that are loaded (or would be): the file's columns plus what happens to each. */
export const loadedCsv = (r: LoadResult) => toCsv([[...r.header, 'line', 'property', 'warnings'], ...r.loaded.map(x => [...x.cells, String(x.line), x.action === 'new' ? 'new' : 'updated', x.warnings.join('; ')])]);

export function PrpImport() {
  const [loads, setLoads] = useState<LoadDoc[] | null>(null);
  const [error, setError] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<LoadResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const edit = can('prp.edit');

  const reload = useCallback(() => fetch('/api/data-loads', { cache: 'no-store' }).then(async r => {
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    setLoads(d.loads); setError('');
  }).catch(e => setError(e.message)), []);
  useEffect(() => { void reload(); }, [reload]);

  const send = async (f: File, commit: boolean) => {
    setBusy(true); setError('');
    try {
      const body = new FormData();
      body.set('file', f); if (commit) body.set('commit', '1');
      const res = await fetch('/api/data-loads', { method: 'POST', body });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
      setResult(d as LoadResult);
      if (commit) { toast(`Loaded ${d.summary.properties.total} properties and ${d.summary.contacts.total} contacts`); void reload(); void loadState(true); }
    } catch (e) {
      setError((e as Error).message);
      if (!commit) { setFile(null); setResult(null); }
    } finally { setBusy(false); }
  };
  const take = (f: File | undefined) => {
    if (!f) return;
    if (!edit) return denied();
    if (f.size > LIMITS.bytes) { setError(`The file is larger than ${LIMITS.bytes / 1024 / 1024} MB`); return; }
    setFile(f); setResult(null); void send(f, false);
  };
  const clear = () => { setFile(null); setResult(null); setError(''); };

  const m = result?.summary;
  const done = !!result?.committed;
  const imp = paged('imp', loads ?? []);
  return <>
    <PageHeader t="Data loads" sub="Add properties and contacts from a file."
      more="The file is checked first and nothing is written until you confirm. The load goes to the app's database only; it is not sent to monday."
      acts={<>
        <button className="btn sec" onClick={() => save('property-template.csv', templateCsv())}><Icon n="file" s={15} />Download template</button>
        {edit ? <button className="btn pri" onClick={() => pick.current?.click()} disabled={busy}><Icon n="upload" s={15} />Load a file</button> : null}
        <input ref={pick} type="file" accept=".csv,.xlsx" data-up="imp" style={{ display: 'none' }} onChange={e => { take(e.target.files?.[0]); e.target.value = ''; }} />
      </>} />
    {error ? <div className="note text-r500 mb-[12px]" role="alert">{error}</div> : null}

    {!file ? <div className="card" data-drop style={{ borderStyle: 'dashed', textAlign: 'center', padding: 28, background: over ? 'var(--bg-soft, #f3f6fb)' : undefined }}
      onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); take(e.dataTransfer.files?.[0]); }}>
      <Icon n="upload" s={26} />
      <p className="m-0 mt-[6px]"><b>Drop a .csv or .xlsx file here</b>{edit ? <> or <button className="btn sec sm" onClick={() => pick.current?.click()}>choose one</button></> : null}</p>
      <p className="sm muted m-0 mt-[4px]">Up to {LIMITS.bytes / 1024 / 1024} MB and {LIMITS.rows.toLocaleString('en-US')} rows. The first sheet of an Excel file is used. {edit ? '' : 'You can see the loads, but loading needs the Properties: change permission.'}</p>
    </div> : null}

    {file && !result ? <div className="card" data-checking><b>{file.name}</b><p className="sm muted m-0">Checking the file…</p></div> : null}

    {file && result && m ? <div className="card" data-preview>
      <div className="flex items-center justify-between gap-[12px] flex-wrap">
        <div><h3 className="m-0"><Icon n={done ? 'check' : 'file'} s={16} />{result.file}</h3>
          <p className="sm muted m-0">{done ? 'Loaded. The data is already in the app.' : 'Checked. Nothing is written yet.'} Database: <b data-db>{result.db}</b></p></div>
      </div>
      <div className={`stats ${KPI_GRID} mt-[12px]`}>
        <div className="stat"><small>Rows in the file</small><b>{m.rows}</b></div>
        <div className="stat"><small>Properties (new / updated)</small><b>{m.properties.new} / {m.properties.updated}</b></div>
        <div className="stat"><small>Contacts (new / updated)</small><b>{m.contacts.new} / {m.contacts.updated}</b></div>
        <div className="stat"><small>New phone numbers</small><b>{m.phonesNew}</b></div>
        <div className="stat"><small>Skipped rows</small><b>{m.skipped}</b></div>
        <div className="stat"><small>Warnings</small><b>{m.warnings}</b></div>
      </div>
      <div className="mt-[12px] flex gap-[8px] flex-wrap items-center" data-actions>
        {!done ? <button className="btn pri" data-confirm onClick={() => void send(file, true)} disabled={busy || !result.loaded.length}><Icon n="check" s={15} />{busy ? 'Loading…' : `Confirm load of ${result.loaded.length.toLocaleString('en-US')} rows`}</button> : null}
        <button className="btn sec" onClick={clear} disabled={busy}>{done ? 'Load another file' : 'Cancel'}</button>
        <span className="muted">|</span>
        <button className="btn sec" data-export="skipped" onClick={() => save(`${base(result.file)}-skipped.csv`, skippedCsv(result))} disabled={!result.skipped.length}><Icon n="file" s={15} />Download skipped rows ({result.skipped.length})</button>
        <button className="btn sec" data-export="loaded" onClick={() => save(`${base(result.file)}-${done ? 'loaded' : 'to-load'}.csv`, loadedCsv(result))} disabled={!result.loaded.length}><Icon n="file" s={15} />Download rows {done ? 'loaded' : 'to load'} ({result.loaded.length})</button>
      </div>
      {result.ignored.length ? <p className="sm muted mt-[10px]">Columns that are not read: <b>{result.ignored.join(', ')}</b>.</p> : null}
      {result.skipped.length ? <div className="mt-[12px]"><b className="sm">Skipped rows</b>
        <ul className="sm m-0 pl-[18px]">{result.skipped.slice(0, 15).map(x => <li key={x.line}>Line {x.line}{x.id ? ` (id ${x.id})` : ''}: {x.why}</li>)}</ul>
        {result.skipped.length > 15 ? <p className="sm muted m-0">…and {result.skipped.length - 15} more in the download.</p> : null}</div> : null}
      {m.warnings ? <div className="mt-[10px]"><b className="sm">Warnings (the row is loaded; the value is left out)</b>
        <ul className="sm m-0 pl-[18px]">{result.loaded.filter(x => x.warnings.length).slice(0, 10).map(x => <li key={x.line}>Line {x.line}: {x.warnings.join('; ')}</li>)}</ul>
        {result.loaded.filter(x => x.warnings.length).length > 10 ? <p className="sm muted m-0">…and more in the download.</p> : null}</div> : null}
      <div className="mt-[12px]"><b className="sm">By audience</b>
        <ul className="sm m-0 pl-[18px]">{m.byAudience.map(a => <li key={a.name}>{a.name}: {a.props} properties, {a.ctWithPhone} contacts with a phone, {a.ctWithoutPhone} without</li>)}</ul></div>
    </div> : null}

    <h3 className="mt-[16px]">Loads written</h3>
    {!loads ? <div className="empty">Loading…</div> : !loads.length ? <div className="empty">No file has been loaded from this page yet.</div> : <>
      <div className="rows">
        <div className={`row head ${ROW}`}><span>Date</span><span>File</span><span>Rows</span><span>Properties</span><span>Contacts</span><span>Skipped</span><span>By</span></div>
        {imp.rows.map(l => <div key={l._id} className={`row ${ROW}`}>
          <div className="cell"><b>{fmtDT(l.at)}</b></div><div className="t"><b>{l.file}</b></div><div className="cell">{l.rows}</div>
          <div className="cell">{l.props.new} new, {l.props.updated} upd.</div><div className="cell">{l.contacts.new} new, {l.contacts.updated} upd.</div>
          <div className="cell">{l.skipped ? <Pill t={String(l.skipped)} cls="amber" /> : '0'}</div><div className="cell muted">{l.by}</div>
        </div>)}
      </div>
      {imp.pager}</>}

    <div className="grid2 mt-[14px]">
      <div className="card"><h3><Icon n="check" s={16} />What a load does</h3><ul className="sm m-0 pl-[18px]">
        <li>Checks every row first and shows what is new, what is updated and what is skipped. Nothing is written until you confirm.</li>
        <li>A property that is already there (same id) is updated from the file. The call history, the lead and the pipeline are left as they are.</li>
        <li>One contact per owner: the same name and mailing address is the same person, with all their properties and phones.</li>
        <li>A contact without a phone is loaded and waits until someone adds a number.</li>
        <li>Goes to the app&rsquo;s database only. Nothing is sent to monday; contacts already in Deals or Active Leads are left out of the call lists by the hourly check.</li>
      </ul></div>
      <div className="card"><h3><Icon n="info" s={16} />The file</h3><ul className="sm m-0 pl-[18px]">
        <li>Download the template to see the columns. Required: id, address, zip, audience, outreach_status, owner_name, mail_address, primary_phone.</li>
        <li>audience must be exactly one of: {ZONE_NAMES.map((z, i) => <span key={z}>{i ? ', ' : ''}<b>{z}</b></span>)}.</li>
        <li>Dates as YYYY-MM-DD. true or false for the yes/no columns. Phones with 10 digits.</li>
        <li>Skipped rows can be downloaded with the reason, fixed and loaded again.</li>
      </ul></div>
      <div className="card border-dashed"><h3><Icon n="layers" s={16} />Phase 2 <P2Tag /></h3><ul className="sm m-0 pl-[18px]"><li>Daily automatic feed instead of manual files.</li><li>Batch enrichment for contacts without a phone, before lists are built.</li><li>New audiences by trigger: property sold, new permit issued, priority contacts.</li></ul></div>
    </div>
  </>;
}
