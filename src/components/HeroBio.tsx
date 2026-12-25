import { useState } from "react";
import Lightbox from "./Lightbox";

export default function HeroBio() {
  const [lightbox, setLightbox] = useState(false);

  return (
    <section>
      <div className="hero-header">
        <h2 className="hero-name">aaron williams</h2>
        <h5 className="hero-location">brooklyn, ny</h5>
      </div>

      <div className="hero-content">
        <div className="prose hero-bio">
          <p>
            hey! i'm aaron. aspiring renaissance man. engineer currently hacking at{" "}
            <a href="https://www.recurse.com" target="_blank" rel="noreferrer">
              recurse center
            </a>.
          </p>
          <p>
            i spent two years as a PM at expedia launching products that drove $7M in annual profit. lately i've been working on a positioning system for augmented reality, check out my projects below.
          </p>
        </div>

        <div className="hero-photo-wrapper">
          <img
            src="/images/hero-400.webp"
            srcSet="/images/hero-200.webp 200w, /images/hero-400.webp 400w"
            sizes="200px"
            width={400}
            height={470}
            fetchPriority="high"
            alt="photo of aaron"
            className="hero-photo"
            tabIndex={0}
            role="button"
            aria-label="View full size photo"
            onClick={() => setLightbox(true)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setLightbox(true);
              }
            }}
          />
        </div>
      </div>

      <Lightbox
        open={lightbox}
        onClose={() => setLightbox(false)}
        src="/images/Platform_9_34_cropped.webp"
        alt="photo of aaron"
      />
    </section>
  );
}
