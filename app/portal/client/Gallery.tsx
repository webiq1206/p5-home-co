"use client";
import { resourceUrl } from "../../lib/portal/navigation.ts";
import { useRef, useState } from "react";
import type { PublishedFile } from "../../lib/portal/files.ts";

export default function Gallery({
  items,
  project,
  previewContact,
}: {
  items: PublishedFile[];
  project: number;
  previewContact?: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const [limit, setLimit] = useState(9);
  const url = (i: number) =>
    resourceUrl("file", project, previewContact) + "&photo=1&key=" + items[i].key;
  const move = (step: number) =>
    setIndex((i) => (i + step + items.length) % items.length);
  const start = useRef(0);
  return (
    <>
      <div className="pj-photos">
        {items.slice(0, limit).map((file, i) => (
          <button
            type="button"
            key={file.key}
            aria-label={"View " + file.name}
            onClick={() => {
              setIndex(i);
              dialog.current?.showModal();
            }}
          >
            <img src={url(i) + "&small=1"} loading="lazy" alt={file.name} />
          </button>
        ))}
      </div>
      {items.length > limit && (
        <button className="pj-link" onClick={() => setLimit(limit + 12)}>
          More photos
        </button>
      )}
      <dialog
        ref={dialog}
        aria-label="Project photos"
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") move(-1);
          if (e.key === "ArrowRight") move(1);
        }}
      >
        <div className="pj-line">
          <span aria-live="polite">
            {index + 1} of {items.length}
          </span>
          <button className="pj-link" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        {items.length > 0 && (
          <img
            src={url(index)}
            alt={items[index].name}
            onTouchStart={(e) => {
              start.current = e.touches[0].clientX;
            }}
            onTouchEnd={(e) => {
              const dx = e.changedTouches[0].clientX - start.current;
              if (Math.abs(dx) > 45) move(dx > 0 ? -1 : 1);
            }}
          />
        )}
        {items.length > 1 && (
          <div className="pj-line">
            <button className="pj-link" onClick={() => move(-1)}>
              Previous
            </button>
            <button className="pj-link" onClick={() => move(1)}>
              Next
            </button>
          </div>
        )}
      </dialog>
    </>
  );
}
