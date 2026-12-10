'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Google reviews as a continuous sliding row (owner, 10 December 2026: "a
 * horizontal, sliding, continuous carousel ... users should be able to click on
 * them and they open the full review ... all widget sizes for the reviews must
 * be the same size"). Kept identical on every family site that shows reviews;
 * each site styles it with the `--rc-*` colours in its own stylesheet.
 *
 * - Every card is the same width and height. A long review is cut on screen,
 *   never in words: the card opens the whole stored text in a dialog.
 * - The row is two identical halves moved by half its width, so it loops with
 *   no jump. Only the first set is read by a screen reader or reached by Tab;
 *   the copies exist to fill the row.
 * - It stops while a pointer is over it, while anything in it has focus,
 *   while a review is open, and with the Pause button. With reduced motion it
 *   does not move: it is one set of cards that scrolls sideways by hand.
 * - Words are shown exactly as stored. No stars, no rating, no review schema.
 */
export type CarouselReview = { readonly name: string; readonly text: string };

type Props = {
  reviews: readonly CarouselReview[];
  profileUrl: string;
  /** Under each name, for example "Google review". */
  source: string;
  /** The accessible name of the row, for example "Google reviews". */
  label: string;
  /** Text of the profile link. */
  linkText?: string;
};

/** Cards in each half of the row, so a half is wider than a large screen. */
const MIN_CARDS_PER_HALF = 6;
/** Seconds for one card to pass. */
const SECONDS_PER_CARD = 9;

export function ReviewsCarousel({ reviews, profileUrl, source, label, linkText = 'See our Google reviews' }: Props) {
  const [paused, setPaused] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const count = reviews.length;
  const repeats = count ? Math.max(1, Math.ceil(MIN_CARDS_PER_HALF / count)) : 0;
  const half = Array.from({ length: repeats }, () => reviews).flat();
  const row = [...half, ...half];
  const duration = `${half.length * SECONDS_PER_CARD}s`;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open !== null && !dialog.open) dialog.showModal();
    if (open === null && dialog.open) dialog.close();
  }, [open]);

  if (!count) return null;
  const current = open === null ? null : reviews[open];

  return (
    <div className="rc" data-paused={paused || open !== null ? 'true' : 'false'}>
      <div className="rc-viewport">
        <ul className="rc-track" aria-label={label} style={{ ['--rc-duration' as string]: duration }}>
          {row.map((review, index) => {
            const copy = index >= count;
            return (
              <li key={`${review.name}-${index}`} className="rc-item" aria-hidden={copy ? true : undefined} data-copy={copy ? '' : undefined}>
                <button
                  type="button"
                  className="rc-card"
                  tabIndex={copy ? -1 : undefined}
                  aria-haspopup="dialog"
                  onClick={() => setOpen(index % count)}
                >
                  <span className="rc-quote">&ldquo;{review.text}&rdquo;</span>
                  <span className="rc-by">
                    <span className="rc-name">{review.name}</span>
                    <span className="rc-source">{source}</span>
                  </span>
                  <span className="rc-more">Read full review</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="rc-controls">
        <button type="button" className="rc-toggle" aria-pressed={paused} onClick={() => setPaused((value) => !value)}>
          {paused ? 'Play reviews' : 'Pause reviews'}
        </button>
        <a className="rc-link" href={profileUrl} target="_blank" rel="noopener">
          {linkText}
        </a>
      </div>
      <dialog
        ref={dialogRef}
        className="rc-dialog"
        aria-labelledby="rc-dialog-name"
        onClose={() => setOpen(null)}
        onClick={(event) => {
          if (event.target === event.currentTarget) setOpen(null);
        }}
      >
        {current ? (
          <figure className="rc-dialog-body">
            <button type="button" className="rc-close" aria-label="Close review" onClick={() => setOpen(null)}>
              <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
            <blockquote>
              <p>&ldquo;{current.text}&rdquo;</p>
            </blockquote>
            <figcaption>
              <span className="rc-name" id="rc-dialog-name">{current.name}</span>
              <span className="rc-source">{source}</span>
            </figcaption>
            <a className="rc-link" href={profileUrl} target="_blank" rel="noopener">
              {linkText}
            </a>
          </figure>
        ) : null}
      </dialog>
    </div>
  );
}
