import { useEffect, useMemo, useRef, useState } from 'react';
import type { StadiumController } from '../simulator/controller';
import type { TifoBlueprint } from '../tifo/primitives/schema';
import { STAND_LABELS_HE } from './presets';
import { decodeTrack, mix, type Sound } from './reel-audio';
import { applyDirection } from './reel-director';
import { storyboard, sequence, framesPerSecond, type Look } from './reel-frames';
import { planReel, cameraNames, type Framing, type ReelShot, type Style } from './reel-plan';

type Props = {
  blueprint: TifoBlueprint;
  controller: StadiumController;
  back: () => void;
  endpoint: string;
  devKey: string;
};
type Edit = { shots: ReelShot[]; style: Style };
type Board = Awaited<ReturnType<typeof storyboard>> & { shots: ReelShot[]; look: Look };

export function ReelExport({ blueprint, controller, back, endpoint, devKey }: Props) {
  const [direction, setDirection] = useState('');
  const [style, setStyle] = useState<Style>();
  const [edit, setEdit] = useState<Edit>();
  const [title, setTitle] = useState(blueprint.title.he);
  const [sound, setSound] = useState<Sound>('stadium');
  const [track, setTrack] = useState<File>();
  const [loadingTrack, setLoadingTrack] = useState(false);
  const [hd, setHD] = useState(true);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<{ url: string; file: File; audio: boolean }>();
  const [error, setError] = useState('');
  const [planning, setPlanning] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [selected, setSelected] = useState(0);
  const [board, setBoard] = useState<Board>();
  const task = useRef<AbortController | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const plan = useMemo(() => planReel(blueprint, direction, style), [blueprint, direction, style]);
  const { shots, style: rhythm } = edit ?? plan;
  const current = shots[selected];
  const duration = shots.reduce((sum, s) => sum + s.seconds, 0);
  const look = useMemo<Look>(
    () => ({
      title: title.trim(),
      style: rhythm,
      color: blueprint.palette[0].color,
      venue: controller.spec.name.he || controller.spec.name.en,
    }),
    [title, rhythm, blueprint, controller],
  );
  const ready = board?.shots === shots && board.look === look;
  const locked = playing || planning || progress !== null;
  useEffect(
    () => () => {
      task.current?.abort();
    },
    [],
  );
  useEffect(
    () => () => {
      if (result) URL.revokeObjectURL(result.url);
    },
    [result],
  );
  useEffect(() => {
    if (!shots.length) return;
    const run = new AbortController();
    const timer = setTimeout(() => {
      storyboard(controller, shots, look, run.signal)
        .then((data) => {
          if (!run.signal.aborted) setBoard({ ...data, shots, look });
        })
        .catch(() => {
          if (!run.signal.aborted) setError('לא ניתן ליצור תצוגה מקדימה. נסו לבחור שכבה אחרת.');
        });
    }, 320);
    return () => {
      clearTimeout(timer);
      run.abort();
    };
  }, [controller, shots, look]);

  function reset() {
    setEdit(undefined);
    setSelected(0);
    setError('');
  }
  function update(patch: Partial<ReelShot>) {
    setEdit({ style: rhythm, shots: shots.map((s, i) => (i === selected ? { ...s, ...patch } : s)) });
    setError('');
  }

  async function direct() {
    if (!direction.trim() || task.current) return;
    const run = new AbortController();
    task.current = run;
    setPlanning(true);
    setError('');
    const timeout = setTimeout(() => run.abort(), 30000);
    try {
      const response = await fetch(endpoint + '/api/studio/chat', {
        method: 'POST',
        signal: run.signal,
        headers: { 'Content-Type': 'application/json', ...(devKey ? { 'x-openai-key': devKey } : {}) },
        body: JSON.stringify({
          mode: 'reel',
          direction,
          layers: plan.options.map(({ kind, label, stand, peak }) => ({ kind, label, stand, peak })),
        }),
      });
      if (!response.ok) throw new Error('Director unavailable');
      setEdit(applyDirection(await response.json(), plan.options));
      setSelected(0);
    } catch {
      setError('בימוי AI לא זמין כרגע. אפשר להמשיך עם העריכה המקומית.');
    } finally {
      clearTimeout(timeout);
      setPlanning(false);
      task.current = null;
    }
  }

  async function loadTrack(file: File) {
    setLoadingTrack(true);
    setError('');
    try {
      const buffer = await decodeTrack(file);
      setTrack(file);
      setSound({ buffer, offset: 0 });
    } catch {
      setError('בחרו קובץ שמע תקין באורך שנייה לפחות ועד 24MB.');
    } finally {
      setLoadingTrack(false);
    }
  }

  async function playDraft() {
    if (task.current || !ready || !preview.current) return;
    const run = new AbortController();
    task.current = run;
    const ctx = preview.current.getContext('2d', { alpha: false })!;
    setPlaying(true);
    setError('');
    const saved = selected;
    let audio: AudioContext | undefined;
    try {
      if (sound !== 'silent') audio = new AudioContext();
      const source = audio?.createBufferSource();
      if (audio && source && sound !== 'silent') {
        source.buffer = mix(shots, rhythm, sound);
        source.connect(audio.destination);
        await audio.resume();
      }
      run.signal.throwIfAborted();
      await controller.captureFrames(async (capture) => {
        const draw = sequence(capture, ctx, shots, board.offsets, look);
        draw(0);
        setSelected(0);
        source?.start();
        const clock = () => audio?.currentTime ?? performance.now() / 1000;
        const start = clock();
        let last = 0;
        while (!run.signal.aborted && !document.hidden) {
          const frame = Math.floor((clock() - start) * framesPerSecond);
          if (frame >= duration * framesPerSecond) break;
          if (frame > last) {
            setSelected(draw(frame).index);
            last = frame;
          }
          await new Promise((resolve) => setTimeout(resolve, 14));
        }
      });
    } catch {
      if (!run.signal.aborted) setError('התצוגה המקדימה לא זמינה. אפשר לנסות בלי שמע.');
    } finally {
      void audio?.close();
      task.current = null;
      setPlaying(false);
      setSelected(saved);
    }
  }

  async function create() {
    if (task.current || !ready) return;
    const run = new AbortController();
    task.current = run;
    setError('');
    setProgress(0);
    try {
      const { renderReel } = await import('./render-reel');
      const video = await renderReel(controller, shots, board.offsets, look, sound, hd, run.signal, (canvas, p) => {
        preview.current?.getContext('2d')?.drawImage(canvas, 0, 0, 270, 480);
        setProgress(p);
      });
      if (!run.signal.aborted) setResult({ ...video, url: URL.createObjectURL(video.file) });
    } catch (e) {
      if (!run.signal.aborted) {
        const code = e instanceof Error ? e.message : '';
        setError(
          code === 'unsupported'
            ? 'אין תמיכה בקידוד הזה. נסו 720p או Chrome בחיבור מאובטח.'
            : code === 'audio'
              ? 'הדפדפן לא תומך בייצוא עם מוזיקה. נסו לבחור ללא קול.'
              : 'יצירת הסרטון נכשלה. נסו רזולוציה נמוכה יותר.',
        );
      }
    } finally {
      task.current = null;
      setProgress(null);
    }
  }

  async function share(file: File) {
    try {
      await navigator.share({ files: [file] });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError'))
        setError('השיתוף לא זמין. אפשר להוריד את הקובץ ולהעלות אותו מהגלריה.');
    }
  }
  return (
    <>
      <div className="reel-top">
        <h3>סרטון היילייטס</h3>
        <span dir="ltr">9:16　/　{duration}s　/　30 fps</span>
        <button type="button" className="st-btn st-btn-ghost" disabled={locked} onClick={back}>
          חזרה ←
        </button>
      </div>
      <div className="reel-layout">
        <div className="reel-monitor">
          {result ? (
            <video
              className="st-reel-screen"
              src={result.url}
              controls
              playsInline
              autoPlay
              muted
              loop
              aria-label="תצוגה מקדימה של הסרטון"
            />
          ) : (
            progress === null &&
            !playing && (
              <>
                {board?.frames[selected] && current && (
                  <img className="st-reel-screen" src={board.frames[selected]} alt={current.label} />
                )}
                {!ready && <span role="status">{current ? 'בוחר זוויות צילום…' : 'אין שכבות להצגה'}</span>}
              </>
            )
          )}
          <canvas
            ref={preview}
            width={270}
            height={480}
            className="st-reel-screen"
            hidden={progress === null && !playing}
          />
          {!result && progress === null && ready && current && (
            <button
              type="button"
              className="reel-play"
              disabled={planning || loadingTrack}
              onClick={() => (playing ? task.current?.abort() : void playDraft())}
            >
              {playing ? '■ עצירה' : '▶ צפייה בטיוטה'}
            </button>
          )}
        </div>
        {result ? (
          <div className="reel-finish">
            <strong>הסרטון מוכן</strong>
            <span dir="ltr">
              {result.file.type.split('/')[1].toUpperCase()} · {hd ? 1080 : 720}p ·{' '}
              {(result.file.size / 1048576).toFixed(1)} MB
            </span>
            <p className="st-modal-sub">
              {result.audio ? 'הפעילו את הקול בנגן כדי לשמוע את הפסקול.' : 'הסרטון יוצא ללא קול.'}
            </p>
            {navigator.canShare?.({ files: [result.file] }) && (
              <button type="button" className="st-btn st-btn-primary" onClick={() => void share(result.file)}>
                שתף סרטון
              </button>
            )}
            <a className="st-btn st-btn-primary" href={result.url} download={result.file.name}>
              הורד {result.file.type.split('/')[1].toUpperCase()}
            </a>
            <button
              type="button"
              className="st-btn st-btn-ghost"
              onClick={() => {
                setResult(undefined);
                setError('');
              }}
            >
              עריכה מחדש
            </button>
          </div>
        ) : progress !== null ? (
          <div className="reel-finish st-reel-heading">
            <strong>יוצר סרטון · {Math.floor(progress * 100)}%</strong>
            <progress value={progress} max={1} aria-label="יצירת סרטון" className="st-reel-progress" />
            <span>הסרטון נוצר במכשיר שלך. השאירו את החלון פתוח.</span>
            <button type="button" className="st-btn st-btn-ghost" onClick={() => task.current?.abort()}>
              ביטול
            </button>
          </div>
        ) : (
          <fieldset disabled={locked} className="reel-tools">
            <div className="reel-styles">
              {(
                [
                  ['rush', 'קצבי', '7s'],
                  ['anthem', 'אצטדיון', '9s'],
                  ['cinema', 'קולנועי', '13s'],
                ] as const
              ).map(([key, label, time]) => (
                <button
                  type="button"
                  key={key}
                  aria-pressed={rhythm === key}
                  onClick={() => {
                    setStyle(key);
                    reset();
                  }}
                >
                  {label} <small dir="ltr">{time}</small>
                </button>
              ))}
            </div>
            <div className="st-reel-label">
              <input
                dir="auto"
                maxLength={300}
                aria-label="הנחיות לעריכה"
                value={direction}
                onChange={(e) => {
                  setDirection(e.target.value);
                  setStyle(undefined);
                  reset();
                }}
                placeholder="למשל, פתח בדגלים וסיים באבוקות"
              />
              <button
                type="button"
                disabled={!direction.trim() || !plan.options.length}
                className="st-btn st-btn-ghost"
                onClick={() => void direct()}
              >
                {planning ? 'מתכנן…' : '✦ בימוי AI'}
              </button>
            </div>
            {direction.trim() && (
              <small>רק לחיצה על בימוי AI שולחת את ההנחיה ופרטי השכבות ל־OpenAI. התמונות והשמע נשארים במכשיר.</small>
            )}
            {direction.trim() && !plan.understood && !edit && (
              <small>אין התאמה מקומית להנחיה. אפשר לנסות בימוי AI.</small>
            )}
            {current ? (
              <>
                <div className="reel-caption">
                  <span>עריכת שוטים</span>
                  <small>בחרו תמונה כדי לשנות שכבה או מצלמה</small>
                </div>
                <ol className="st-reel-list" dir="ltr">
                  {shots.map((s, i) => (
                    <li key={i}>
                      <button
                        type="button"
                        aria-pressed={selected === i}
                        onClick={() => setSelected(i)}
                        aria-label={s.label + ' ' + (i + 1)}
                      >
                        {board?.frames[i] && <img src={board.frames[i]} alt="" />}
                        <span>{s.seconds}s</span>
                      </button>
                    </li>
                  ))}
                </ol>
                <div className="reel-row">
                  <select
                    aria-label="שכבה"
                    value={current.id}
                    onChange={(e) => update(plan.options.find((o) => o.id === e.target.value)!)}
                  >
                    {plan.options.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.label} · {STAND_LABELS_HE[o.stand]}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="תנועת מצלמה"
                    value={current.framing}
                    onChange={(e) => update({ framing: e.target.value as Framing })}
                  >
                    {Object.entries(cameraNames).map(([k, name]) => (
                      <option key={k} value={k}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            ) : (
              <p className="st-modal-warn">אין שכבות מתאימות. שנו את ההנחיה או הציגו שכבה בסטודיו.</p>
            )}
            <label className="reel-row">
              כותרת
              <input
                dir="auto"
                maxLength={100}
                placeholder="ללא כותרת"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <div className="reel-row">
              <label htmlFor="reel-mix">פסקול</label>
              <select
                id="reel-mix"
                value={typeof sound === 'object' ? 'track' : sound}
                disabled={loadingTrack}
                onChange={(e) => {
                  if (e.target.value === 'track') fileInput.current?.click();
                  else setSound(e.target.value === 'stadium' ? 'stadium' : 'silent');
                }}
              >
                <option value="stadium">תופים ובס</option>
                <option value="silent">ללא קול</option>
                <option value="track">
                  {loadingTrack ? 'טוען…' : typeof sound === 'object' ? track?.name : 'בחירת שיר…'}
                </option>
              </select>
              <input
                hidden
                ref={fileInput}
                type="file"
                accept="audio/*"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void loadTrack(f);
                  e.target.value = '';
                }}
              />
              <select
                dir="ltr"
                aria-label="רזולוציה"
                value={hd ? '1080' : '720'}
                onChange={(e) => setHD(e.target.value === '1080')}
              >
                <option value="1080">1080p</option>
                <option value="720">720p</option>
              </select>
            </div>
            {typeof sound === 'object' && (
              <label className="reel-row">
                התחלה{' '}
                <input
                  type="range"
                  dir="ltr"
                  min="0"
                  max={Math.max(0, sound.buffer.duration - duration)}
                  step=".1"
                  value={sound.offset}
                  onChange={(e) => setSound({ ...sound, offset: Number(e.target.value) })}
                />
                <span dir="ltr">{sound.offset.toFixed(1)}s</span>
              </label>
            )}
            <div className="st-modal-btns">
              <button
                type="button"
                className="st-btn st-btn-primary"
                disabled={!current || !ready || loadingTrack}
                onClick={() => void create()}
              >
                צור סרטון · {duration} שנ׳
              </button>
              {edit && (
                <button type="button" className="st-btn st-btn-ghost" onClick={reset}>
                  איפוס שוטים
                </button>
              )}
            </div>
          </fieldset>
        )}
      </div>
      {error && (
        <p role="alert" className="st-modal-err">
          {error}
        </p>
      )}
    </>
  );
}
