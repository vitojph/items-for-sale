(() => {
  const dataEl = document.getElementById("catalog-data");
  if (!dataEl) return;

  const catalog = JSON.parse(dataEl.textContent || "{}");
  const items = Array.isArray(catalog.items) ? catalog.items : [];
  const contact = catalog.site && catalog.site.contact ? catalog.site.contact : { mode: "no-public-contact", email: "" };
  const itemsBySlug = new Map(items.map((item) => [item.slug, item]));

  const lightbox = document.getElementById("lightbox");
  const lbTitle = document.getElementById("lightbox-title");
  const lbCounter = document.getElementById("lightbox-counter");
  const lbSourceWebp = document.getElementById("lightbox-source-webp");
  const lbImg = document.getElementById("lightbox-img");
  const lbThumbs = document.getElementById("lightbox-thumbs");
  const lbBadges = document.getElementById("lightbox-badges");
  const lbDesc = document.getElementById("lightbox-description");
  const lbExternal = document.getElementById("lightbox-external-link");
  const lbContact = document.getElementById("lightbox-contact-link");
  const lbCopy = document.getElementById("lightbox-copy");
  const lbPrev = document.getElementById("lightbox-prev");
  const lbNext = document.getElementById("lightbox-next");
  const lbClose = document.getElementById("lightbox-close");
  const lbStage = document.getElementById("lightbox-stage");

  let activeItem = null;
  let activePhotoIndex = 0;
  let lastTrigger = null;
  let touchStartX = null;

  function itemUrl(slug) {
    const base = window.location.href.split("#")[0];
    return `${base}#${encodeURIComponent(slug)}`;
  }

  async function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall through to execCommand fallback for non-secure or restricted contexts.
      }
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }

  function flashButton(btn, label) {
    const original = btn.dataset.originalLabel || btn.textContent;
    btn.dataset.originalLabel = original;
    btn.textContent = label;
    window.clearTimeout(btn._copyTimer);
    btn._copyTimer = window.setTimeout(() => {
      btn.textContent = original;
    }, 1800);
  }

  function renderBadges(container, item) {
    container.textContent = "";
    if (item.price) {
      const span = document.createElement("span");
      span.className = "badge badge-price";
      span.textContent = item.price;
      container.appendChild(span);
    }
    if (item.status && item.status !== "available") {
      const span = document.createElement("span");
      span.className = `badge badge-${item.status}`;
      span.textContent = item.status.charAt(0).toUpperCase() + item.status.slice(1);
      container.appendChild(span);
    }
  }

  function renderPhoto() {
    if (!activeItem || !activeItem.photos.length) {
      lbCounter.textContent = "";
      lbSourceWebp.srcset = "";
      lbImg.removeAttribute("src");
      lbImg.alt = "";
      lbPrev.disabled = true;
      lbNext.disabled = true;
      lbStage.hidden = true;
      lbThumbs.hidden = true;
      return;
    }
    lbStage.hidden = false;
    lbThumbs.hidden = false;
    const total = activeItem.photos.length;
    const photo = activeItem.photos[activePhotoIndex];

    lbCounter.textContent = `${activePhotoIndex + 1} of ${total}`;
    lbSourceWebp.srcset = photo.fullWebp;
    lbImg.src = photo.fullJpeg;
    lbImg.alt = `${activeItem.title} photo ${activePhotoIndex + 1} of ${total}`;
    lbPrev.disabled = total <= 1;
    lbNext.disabled = total <= 1;

    const thumbButtons = lbThumbs.querySelectorAll(".thumb-btn");
    thumbButtons.forEach((btn, idx) => {
      const isActive = idx === activePhotoIndex;
      btn.classList.toggle("is-active", isActive);
      btn.setAttribute("aria-current", isActive ? "true" : "false");
    });
  }

  function openLightbox(slug, { updateHash = true, trigger = null } = {}) {
    const item = itemsBySlug.get(slug);
    if (!item) return;

    activeItem = item;
    activePhotoIndex = 0;
    lastTrigger = trigger || document.activeElement;

    lbTitle.textContent = item.title;
    lbDesc.textContent = item.description;
    renderBadges(lbBadges, item);

    if (item.link) {
      lbExternal.href = item.link;
      lbExternal.hidden = false;
    } else {
      lbExternal.hidden = true;
      lbExternal.removeAttribute("href");
    }

    if (contact.mode === "email-contact" && contact.email) {
      const subject = encodeURIComponent(`Interested in: ${item.title}`);
      lbContact.href = `mailto:${contact.email}?subject=${subject}`;
      lbContact.hidden = false;
    } else {
      lbContact.hidden = true;
      lbContact.removeAttribute("href");
    }

    lbThumbs.textContent = "";
    item.photos.forEach((photo, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "thumb-btn";
      btn.setAttribute("aria-label", `Show photo ${idx + 1} of ${item.photos.length}`);
      const img = document.createElement("img");
      img.src = photo.thumbWebp;
      img.alt = "";
      img.loading = "lazy";
      btn.appendChild(img);
      btn.addEventListener("click", () => {
        activePhotoIndex = idx;
        renderPhoto();
      });
      lbThumbs.appendChild(btn);
    });

    renderPhoto();

    lightbox.hidden = false;
    document.body.classList.add("lightbox-open");

    const encodedHash = `#${encodeURIComponent(item.slug)}`;
    if (updateHash && window.location.hash !== encodedHash) {
      history.replaceState(null, "", encodedHash);
    }

    lbClose.focus();
  }

  function closeLightbox({ updateHash = true } = {}) {
    if (lightbox.hidden) return;
    lightbox.hidden = true;
    document.body.classList.remove("lightbox-open");
    activeItem = null;

    if (updateHash && window.location.hash) {
      history.replaceState(null, "", window.location.pathname + window.location.search);
    }

    if (lastTrigger && typeof lastTrigger.focus === "function") {
      lastTrigger.focus();
    }
    lastTrigger = null;
  }

  function stepPhoto(delta) {
    if (!activeItem || activeItem.photos.length <= 1) return;
    const total = activeItem.photos.length;
    activePhotoIndex = (activePhotoIndex + delta + total) % total;
    renderPhoto();
  }

  document.addEventListener("click", async (event) => {
    const openTrigger = event.target.closest("[data-open-item]");
    if (openTrigger) {
      openLightbox(openTrigger.dataset.openItem, { trigger: openTrigger });
      return;
    }

    const copyTrigger = event.target.closest("[data-copy-slug]");
    if (copyTrigger) {
      const url = itemUrl(copyTrigger.dataset.copySlug);
      const copied = await copyText(url);
      flashButton(copyTrigger, copied ? "Copied!" : "Copy failed");
      return;
    }

    if (event.target.closest("[data-close-lightbox]")) {
      closeLightbox();
    }
  });

  lbClose.addEventListener("click", () => closeLightbox());
  lbPrev.addEventListener("click", () => stepPhoto(-1));
  lbNext.addEventListener("click", () => stepPhoto(1));

  lbCopy.addEventListener("click", async () => {
    if (!activeItem) return;
    const copied = await copyText(itemUrl(activeItem.slug));
    flashButton(lbCopy, copied ? "Copied!" : "Copy failed");
  });

  document.addEventListener("keydown", (event) => {
    if (lightbox.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeLightbox();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      stepPhoto(1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      stepPhoto(-1);
    }
  });

  lbStage.addEventListener("touchstart", (event) => {
    if (event.touches.length === 1) {
      touchStartX = event.touches[0].clientX;
    }
  }, { passive: true });

  lbStage.addEventListener("touchend", (event) => {
    if (touchStartX === null || event.changedTouches.length !== 1) return;
    const dx = event.changedTouches[0].clientX - touchStartX;
    touchStartX = null;
    if (Math.abs(dx) >= 40) {
      stepPhoto(dx < 0 ? 1 : -1);
    }
  }, { passive: true });

  function syncFromHash() {
    let slug = "";
    try {
      slug = decodeURIComponent(window.location.hash.replace(/^#/, ""));
    } catch {
      return;
    }
    if (slug && itemsBySlug.has(slug)) {
      openLightbox(slug, { updateHash: false });
    } else if (!slug && !lightbox.hidden) {
      closeLightbox({ updateHash: false });
    }
  }

  window.addEventListener("hashchange", syncFromHash);
  syncFromHash();
})();
