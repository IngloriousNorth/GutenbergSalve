const storage = browser.storage.local;

// Serialize all storage.local mutations to eliminate read-modify-write races
let storageQueue = Promise.resolve();
function enqueueStorage(task) {
  const next = storageQueue.then(task, task);
  storageQueue = next.catch(() => {});
  return next;
}

function getBookIdFromUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    const match = u.pathname.match(/(\d+)/);
    return match ? match[1] : urlStr;
  } catch {
    return urlStr;
  }
}

function cleanText(str) {
  return (str || "").replace(/\s+/g, " ").trim();
}

function extractTitleAndAuthor(linkEl) {
  let title = "";
  let author = "";

  const rows = document.querySelectorAll("table.bibrec tr, tr");
  for (const row of rows) {
    const th = cleanText(row.querySelector("th")?.textContent).toLowerCase();
    const td = cleanText(row.querySelector("td")?.textContent);
    if (!td) continue;

    if (!title && th === "title") {
      title = td;
    } else if (!author && (th === "author" || th.startsWith("author"))) {
      author = td.replace(/\s*\([^)]*\)\s*/g, "").trim();
    }
  }

  if (!title && linkEl) {
    title = cleanText(linkEl.getAttribute("title"));
  }
  if (!title) {
    title =
      cleanText(document.querySelector('meta[name="dc.title"]')?.content) ||
      cleanText(document.querySelector("h1")?.textContent) ||
      (linkEl ? cleanText(linkEl.textContent) : "") ||
      cleanText(document.title).replace(/^The Project Gutenberg eBook of\s*/i, "") ||
      window.location.href;
  }

  if (!author) {
    const authorLink = document.querySelector(
      'table.bibrec a[href*="/ebooks/author/"], a[href*="/ebooks/author/"]'
    );
    author =
      cleanText(authorLink?.textContent) ||
      cleanText(document.querySelector('meta[name="dc.creator"]')?.content) ||
      "";
  }

  const formattedLabel = author ? `${title} - ${author}` : title;
  return { title, author, formattedLabel };
}

function isReadOnlineLink(linkEl) {
  const href = linkEl.href || "";
  if (!/gutenberg\.org/i.test(href)) return false;

  const text = cleanText(linkEl.textContent);
  const titleAttr = cleanText(linkEl.getAttribute("title"));
  const ariaLabel = cleanText(linkEl.getAttribute("aria-label"));

  return (
    /read\s*online/i.test(text) ||
    /read\s*online/i.test(titleAttr) ||
    /read\s*online/i.test(ariaLabel) ||
    /\/cache\/epub\/\d+\/pg\d+.*\.html/i.test(href) ||
    (/\/files\/\d+\//.test(href) && /\.html?$/i.test(href)) ||
    /\/ebooks\/\d+\.html\.images/i.test(href)
  );
}

function isBookReaderPage() {
  const href = window.location.href;
  return (
    /\/cache\/epub\/\d+\/pg\d+.*\.html/i.test(href) ||
    (/\/files\/\d+\//.test(href) && /\.html?$/i.test(href)) ||
    /\/ebooks\/\d+\.html\.images/i.test(href)
  );
}

function findBookIndex(books, urlStr, id) {
  const base = (urlStr || "").split("#")[0];
  return books.findIndex(
    (b) =>
      b.url.split("#")[0] === base ||
      base.startsWith(b.url.split("#")[0]) ||
      (id && b.id === id)
  );
}

function recordBookFromLink(link) {
  const href = link.href.split("#")[0];
  const id = getBookIdFromUrl(href);
  const { title, author, formattedLabel } = extractTitleAndAuthor(link);

  return enqueueStorage(async () => {
    const { books = [] } = await storage.get("books");
    const existingIndex = findBookIndex(books, href, id);

    if (existingIndex === -1) {
      books.push({
        id,
        title,
        author,
        label: formattedLabel,
        url: link.href,
        clickedAt: new Date().toISOString(),
        Bookmark: { Target: null }
      });
      await storage.set({ books });
    } else {
      const existing = books[existingIndex];
      if (title && (!existing.title || existing.title === existing.url)) {
        existing.title = title;
      }
      if (author && !existing.author) existing.author = author;
      if (formattedLabel && (!existing.label || existing.label === existing.url)) {
        existing.label = formattedLabel;
      }
      await storage.set({ books });
    }
  });
}

function handleReadOnlineEvent(event) {
  const link = event.target.closest("a[href]");
  if (!link || !isReadOnlineLink(link)) return;
  recordBookFromLink(link);
}

document.addEventListener("pointerdown", handleReadOnlineEvent, true);
document.addEventListener("click", handleReadOnlineEvent, true);

function ensureCurrentBookRecorded() {
  if (!isBookReaderPage()) return Promise.resolve();
  const baseUrl = window.location.href.split("#")[0];
  const id = getBookIdFromUrl(baseUrl);
  const { title, author, formattedLabel } = extractTitleAndAuthor(null);

  return enqueueStorage(async () => {
    const { books = [] } = await storage.get("books");
    const idx = findBookIndex(books, baseUrl, id);
    if (idx === -1) {
      books.push({
        id,
        title,
        author,
        label: formattedLabel,
        url: baseUrl,
        clickedAt: new Date().toISOString(),
        Bookmark: { Target: null }
      });
      await storage.set({ books });
    }
  });
}

function isMultiWorkEdition() {
  const pageTitle = document.title || "";
  const h1Text = cleanText(document.querySelector("h1")?.textContent);
  const combined = `${pageTitle} ${h1Text}`;
  return /(complete\s+works|collected\s+works|selected\s+works|anthology|compilation|edited\s+by|omnibus|treasury|miscellany)/i.test(
    combined
  );
}

function isSectionOrChapterLabel(text) {
  return /^(chapter|book|part|section|letter|stave|act|scene|canto|volume|poem|essay|story|tale|paper|no\.|i+|v|x)\b/i.test(
    text
  );
}

function looksLikeWorkTitle(text, tagName) {
  if (!text || text.length > 140) return false;
  if (/^(project gutenberg|contents|table of contents|introduction|preface|index|notes|appendix|glossary)\b/i.test(text)) {
    return false;
  }
  if (/^(chapter|book|part|section|letter|stave|act|scene|canto|volume)\s+[ivxlcdm0-9]+\b/i.test(text)) {
    return false;
  }
  const isAllCaps =
    text === text.toUpperCase() && /[A-Z]{3}/.test(text) && text.length >= 4;
  return ["H1", "H2"].includes(tagName) || isAllCaps;
}

function findEnclosingWork(headings, currentIndex) {
  for (let i = currentIndex - 1; i >= 0; i--) {
    const el = headings[i];
    const text = cleanText(el.textContent);
    if (looksLikeWorkTitle(text, el.tagName)) return text;
  }
  return null;
}

function getChapterHeadings() {
  // Include h1-h4 and Gutenberg chapter-like blocks, including nested headings (Pride and Prejudice)
  const candidates = Array.from(
    document.querySelectorAll("h1, h2, h3, h4, p.chapter, div.chapter, p, div")
  );

  return candidates.filter((el) => {
    const tag = el.tagName;
    if (["H1", "H2", "H3", "H4"].includes(tag)) {
      const text = cleanText(el.textContent);
      return text.length > 0 && text.length <= 220;
    }
    if (el.children.length > 3) return false;
    const text = cleanText(el.textContent);
    if (!text || text.length > 160) return false;
    return isSectionOrChapterLabel(text);
  });
}

function findAnchorForElement(el) {
  if (el.id) return `#${el.id}`;
  const named = el.querySelector("[id], a[name]");
  if (named) {
    const id = named.id || named.getAttribute("name");
    if (id) return `#${id}`;
  }
  const prev = el.previousElementSibling;
  if (prev && prev.tagName === "A" && prev.getAttribute("name") && !prev.textContent.trim()) {
    return `#${prev.getAttribute("name")}`;
  }
  return null;
}

function setBookmarkTarget(target, { force = false } = {}) {
  const currentUrl = window.location.href.split("#")[0];
  const currentId = getBookIdFromUrl(currentUrl);

  return enqueueStorage(async () => {
    const { books = [] } = await storage.get("books");
    const idx = findBookIndex(books, currentUrl, currentId);
    if (idx === -1) return;

    const prev = books[idx].Bookmark?.Target;
    if (
      !force &&
      prev &&
      prev.chapter === target.chapter &&
      Math.abs((prev.scrollY || 0) - target.scrollY) < 40
    ) {
      return;
    }

    books[idx].Bookmark = {
      ...(books[idx].Bookmark || {}),
      Target: target
    };

    await storage.set({ books });
  });
}

let isRestoringScroll = false;
let headingsCache = [];

function buildTargetFromHeading(el, headings) {
  const index = headings.indexOf(el);
  const verbatimText = el.textContent; // Preserves exact heading text on click/bookmark
  const sectionText = cleanText(verbatimText);
  const anchor = findAnchorForElement(el);
  const absTop = Math.round(el.getBoundingClientRect().top + window.scrollY);

  let work = null;
  let chapterDisplay = verbatimText;

  if (isMultiWorkEdition() || isSectionOrChapterLabel(sectionText)) {
    work = findEnclosingWork(headings, index);
    if (work && work.toLowerCase() !== sectionText.toLowerCase()) {
      chapterDisplay = `${work} — ${verbatimText.trim()}`;
    }
  }

  return {
    chapter: chapterDisplay,
    section: verbatimText,
    work,
    anchor,
    scrollY: absTop,
    url: window.location.href.split("#")[0],
    updatedAt: new Date().toISOString()
  };
}

// Clicking a chapter heading ALWAYS updates the bookmark verbatim
function bindHeadingClicks(headings) {
  const headingSet = new Set(headings);
  document.addEventListener(
    "click",
    (event) => {
      let node = event.target.closest("h1, h2, h3, h4, p, div");
      while (node && !headingSet.has(node)) {
        node = node.parentElement;
      }
      if (!node) return;
      const target = buildTargetFromHeading(node, headings);
      setBookmarkTarget(target, { force: true });
    },
    true
  );
}

function syncActiveHeadingFromScroll() {
  if (isRestoringScroll || !headingsCache.length) return;
  const threshold = 120;
  let active = null;

  for (const el of headingsCache) {
    const top = el.getBoundingClientRect().top;
    if (top <= threshold) {
      active = el;
    } else {
      break;
    }
  }

  if (!active) return;
  const target = buildTargetFromHeading(active, headingsCache);
  setBookmarkTarget(target);
}

function findHeadingByChapterText(chapterText) {
  if (!chapterText) return null;
  const targetClean = cleanText(chapterText).toLowerCase();
  return (
    headingsCache.find((el) => cleanText(el.textContent).toLowerCase() === targetClean) ||
    headingsCache.find((el) => targetClean.endsWith(cleanText(el.textContent).toLowerCase())) ||
    null
  );
}

function applyScrollTarget(jump) {
  let el = null;
  if (jump.anchor) {
    el = document.getElementById(jump.anchor) || document.querySelector(`[name="${CSS.escape(jump.anchor)}"]`);
  }
  if (!el && jump.section) {
    el = findHeadingByChapterText(jump.section);
  }
  if (!el && jump.chapter) {
    el = findHeadingByChapterText(jump.chapter);
  }

  if (el) {
    el.scrollIntoView({ behavior: "instant", block: "start" });
    return true;
  }
  if (typeof jump.scrollY === "number" && jump.scrollY > 0) {
    window.scrollTo({ top: jump.scrollY, behavior: "instant" });
    return true;
  }
  return false;
}

async function restorePendingJumpIfAny() {
  const { pendingJump } = await storage.get("pendingJump");
  if (!pendingJump) return;

  const ageMs = Date.now() - (pendingJump.createdAt || 0);
  if (ageMs > 30000) {
    await enqueueStorage(() => storage.remove("pendingJump"));
    return;
  }

  const currentBase = window.location.href.split("#")[0];
  const currentId = getBookIdFromUrl(currentBase);
  if (pendingJump.baseUrl !== currentBase && pendingJump.bookId !== currentId) {
    return;
  }

  isRestoringScroll = true;
  await enqueueStorage(() => storage.remove("pendingJump"));

  const restoreOnce = () => {
    requestAnimationFrame(() => applyScrollTarget(pendingJump));
  };

  if (document.readyState === "complete") {
    restoreOnce();
  } else {
    window.addEventListener("load", restoreOnce, { once: true });
  }

  // Single settle pass after fonts/images finish laying out
  setTimeout(() => {
    applyScrollTarget(pendingJump);
    isRestoringScroll = false;
  }, 600);
}

function observeChaptersAutomatically() {
  headingsCache = getChapterHeadings();
  if (!headingsCache.length) return;

  bindHeadingClicks(headingsCache);

  let scrollTimer = null;
  const onScroll = () => {
    if (scrollTimer) return;
    scrollTimer = setTimeout(() => {
      scrollTimer = null;
      syncActiveHeadingFromScroll();
    }, 150);
  };

  window.addEventListener("scroll", onScroll, { passive: true });

  const observer = new IntersectionObserver(
    () => {
      if (!isRestoringScroll) syncActiveHeadingFromScroll();
    },
    { root: null, rootMargin: "-10% 0px -80% 0px", threshold: 0 }
  );

  headingsCache.forEach((h) => observer.observe(h));
}

async function init() {
  await ensureCurrentBookRecorded();
  await restorePendingJumpIfAny();
  observeChaptersAutomatically();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}

window.addEventListener("pageshow", () => {
  ensureCurrentBookRecorded();
  restorePendingJumpIfAny();
});