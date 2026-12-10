'use client';

import { createPortal } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import styles from './PhotoView.module.css';

type Photo = { src: string; alt: string; label?: string };

/** Opt in only at an editorial image. Keep the original responsive image in the page. */
export function PhotoView({ photos, start = 0 }: { photos: Photo[]; start?: number }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [index, setIndex] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const photo = photos[index ?? start];
  const multiple = photos.length > 1;
  useEffect(() => {
    if (index !== null && !dialog.current?.open) dialog.current?.showModal();
  }, [index]);
  if (!photo) return null;

  function move(by: number) {
    setFailed(false);
    setIndex(i => ((i ?? start) + by + photos.length) % photos.length);
  }

  return (
    <>
      <button type="button" ref={trigger} className={styles.open} data-photo-open=""
        aria-haspopup="dialog" aria-label={`Enlarge photo, ${photos[start].label || photos[start].alt}`}
        onClick={() => {
          setFailed(false);
          setIndex(start);
        }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6" />
        </svg>
      </button>
      {index !== null && createPortal(<dialog ref={dialog} className={styles.viewer} aria-label="Photo viewer"
        onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}
        onClose={() => { setIndex(null); trigger.current?.focus({ preventScroll: true }); }}
        onKeyDown={e => {
          if (!multiple || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
          e.preventDefault();
          move(e.key === 'ArrowRight' ? 1 : -1);
        }}>
        <div className={styles.tools}>
          <span aria-live="polite" aria-atomic="true">
            {multiple && `${(index ?? start) + 1} of ${photos.length} · `}{photo.label || 'Full photo'}
          </span>
          <button type="button" aria-label="Close photo" onClick={() => dialog.current?.close()}>×</button>
        </div>
        {index !== null && (failed
          ? <p className={styles.image} role="alert">This photo couldn’t load. Close this view to return to the page.</p>
          : /* eslint-disable-next-line @next/next/no-img-element */
            <img key={photo.src} className={styles.image} src={photo.src} alt={photo.alt} onError={() => setFailed(true)} />)}
        {multiple && <div className={styles.controls}>
          <button type="button" onClick={() => move(-1)}>Previous</button>
          <button type="button" onClick={() => move(1)}>Next</button>
        </div>}
      </dialog>, document.body)}
    </>
  );
}
