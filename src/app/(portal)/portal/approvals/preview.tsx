"use client";

// The preview of an image or PDF a client is asked to approve (S36 mockup
// states 2, 3, 6 and 7). The file is read from the portal's own scoped route
// and shown from the browser's copy of it, so that a failure can be told apart
// and retried. Never a link's page: a link is never fetched.
import { useEffect, useState } from "react";

type Phase =
  | { status: "loading" }
  | { status: "ready"; url: string }
  | { status: "failed" };

export function Preview({
  kind,
  name,
  summary,
  src,
  download,
  typeLabel,
  downloadStyle = "btn-primary",
}: {
  kind: "image" | "pdf";
  name: string;
  /** "PDF, 2.4 MB" */
  summary: string;
  /** The portal's file route, asked to show the file in place. */
  src: string;
  download: string;
  typeLabel: string;
  /** Of Download when the preview fails: primary in the portal (S36), secondary on the link page (S44). */
  downloadStyle?: "btn-primary" | "btn-secondary";
}) {
  const [phase, setPhase] = useState<Phase>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let url: string | null = null;
    fetch(src, { credentials: "same-origin", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("not ok");
        const blob = await response.blob();
        url = URL.createObjectURL(blob);
        setPhase({ status: "ready", url });
      })
      .catch(() => {
        if (!controller.signal.aborted) setPhase({ status: "failed" });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [src, attempt]);

  const caption = (detail: string) => (
    <figcaption>
      <strong>{name}</strong>
      <span>{detail}</span>
    </figcaption>
  );

  if (phase.status === "loading") {
    return (
      <figure className="pframe loading" aria-busy="true">
        {caption("Loading preview")}
        <div className="canvas">
          <span className="spinner dark" aria-hidden="true" />
          <span className="sr">Loading preview</span>
        </div>
      </figure>
    );
  }
  if (phase.status === "failed") {
    return (
      <figure className="pframe failed">
        {caption(summary)}
        <div className="canvas" role="alert">
          <p>The preview did not load.</p>
          <p style={{ fontWeight: 400 }}>
            You can still download the file to open it on your device.
          </p>
          <div className="row">
            <a className={`btn ${downloadStyle} btn-small`} href={download}>
              Download {typeLabel}
            </a>
            <button
              className="btn btn-secondary btn-small"
              type="button"
              onClick={() => {
                setPhase({ status: "loading" });
                setAttempt((n) => n + 1);
              }}
            >
              Try the preview again
            </button>
          </div>
        </div>
      </figure>
    );
  }
  return (
    <figure className="pframe">
      {caption(summary)}
      {kind === "image" ? (
        // eslint-disable-next-line @next/next/no-img-element -- a private blob
        <img
          className="canvas"
          src={phase.url}
          alt={`Preview of ${name}`}
          onError={() => setPhase({ status: "failed" })}
        />
      ) : (
        <iframe className="canvas" src={phase.url} title={`Preview of ${name}`} />
      )}
    </figure>
  );
}
