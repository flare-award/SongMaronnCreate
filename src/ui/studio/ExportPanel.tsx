/** Экспорт: Full Track / Instrumental / Vocal + версии (Slowed/Sped Up) + стемы. */
import { useState } from 'react';
import { Disc3, Download, Layers, Loader2, Mic, Music2 } from 'lucide-react';
import { useStore } from '../../state/store';
import { VERSION_LABELS, type AudioFormat, type ExportTarget, type VersionId } from '../../audio/export';
import type { TrackGroup } from '../../engine/compose';

const QUALITY: { id: AudioFormat; label: string }[] = [
  { id: 'wav16', label: 'WAV 16-bit' },
  { id: 'wav24', label: 'WAV 24-bit' },
  { id: 'mp3-320', label: 'MP3 320' },
  { id: 'mp3-192', label: 'MP3 192' },
];

const STEMS: { group: TrackGroup; label: string }[] = [
  { group: 'drums', label: 'Ударные' },
  { group: 'bass', label: '808 / Бас' },
  { group: 'harmony', label: 'Гармония' },
  { group: 'lead', label: 'Мелодия' },
  { group: 'fx', label: 'FX' },
];

export function ExportPanel() {
  const exporting = useStore((s) => s.exporting);
  const exportAudio = useStore((s) => s.exportAudio);
  const exportStem = useStore((s) => s.exportStem);
  const hasVocal = useStore((s) => !!s.vocalProcessedBuffer || !!s.vocalRawBuffer);
  const hasBeat = useStore((s) => !!s.beatBuffer);
  const beatSource = useStore((s) => s.beatSource);
  const version = useStore((s) => s.version);

  const [format, setFormat] = useState<AudioFormat>('wav16');
  const [exportVersion, setExportVersion] = useState<VersionId>('original');
  const [showStems, setShowStems] = useState(false);

  if (!hasBeat) return null;

  const rows: { target: ExportTarget; icon: React.ReactNode; name: string; desc: string; enabled: boolean }[] = [
    { target: 'full', icon: <Disc3 size={17} />, name: 'Full Track', desc: 'Бит + вокал, финальное сведение', enabled: hasVocal },
    { target: 'beat', icon: <Music2 size={17} />, name: 'Instrumental', desc: 'Только инструментальный бит', enabled: true },
    { target: 'vocal', icon: <Mic size={17} />, name: 'Vocal', desc: 'Вокал с обработкой, без бита', enabled: hasVocal },
  ];

  return (
    <div className="side__section">
      <div className="side__sectionhead">
        <span className="label">Скачать</span>
      </div>

      <div className="genset__inline" style={{ justifyContent: 'space-between' }}>
        <select className="select" style={{ height: 30, fontSize: 12 }} value={format} onChange={(e) => setFormat(e.target.value as AudioFormat)} aria-label="Формат экспорта">
          {QUALITY.map((q) => <option key={q.id} value={q.id}>{q.label}</option>)}
        </select>
        <select className="select" style={{ height: 30, fontSize: 12 }} value={exportVersion} onChange={(e) => setExportVersion(e.target.value as VersionId)} aria-label="Версия трека">
          {(Object.keys(VERSION_LABELS) as VersionId[]).map((v) => (
            <option key={v} value={v}>{VERSION_LABELS[v]}{v === version ? ' · текущая' : ''}</option>
          ))}
        </select>
      </div>

      <div className="exportgrid">
        {rows.map((r) => (
          <div className="exportrow" key={r.target} style={!r.enabled ? { opacity: 0.45 } : undefined}>
            <div className="exportrow__icon">{r.icon}</div>
            <div className="exportrow__text">
              <div className="exportrow__name">{r.name}</div>
              <div className="exportrow__desc">{r.desc}</div>
            </div>
            <div className="exportrow__btns">
              <button
                className="btn btn--sm"
                disabled={!r.enabled || exporting !== null}
                onClick={() => void exportAudio(r.target, format, exportVersion)}
              >
                {exporting === `${r.target}-${exportVersion}-${format}` ? <Loader2 size={13} className="spin" /> : <Download size={13} />}
                Скачать
              </button>
            </div>
          </div>
        ))}
      </div>

      {beatSource === 'engine' && (
        <>
          <button className="btn btn--ghost btn--sm" style={{ alignSelf: 'flex-start' }} onClick={() => setShowStems(!showStems)}>
            <Layers size={13} />
            {showStems ? 'Скрыть стемы' : 'Стемы (отдельные дорожки бита)'}
          </button>
          {showStems && (
            <div className="exportgrid">
              {STEMS.map((s) => (
                <div className="exportrow" key={s.group}>
                  <div className="exportrow__text">
                    <div className="exportrow__name" style={{ fontSize: 12 }}>{s.label}</div>
                  </div>
                  <button
                    className="btn btn--sm"
                    disabled={exporting !== null}
                    onClick={() => void exportStem(s.group, format)}
                  >
                    {exporting === `stem-${s.group}` ? <Loader2 size={13} className="spin" /> : <Download size={13} />}
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
