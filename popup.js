const storage = browser.storage.local;

function getBookDisplayName(book) {
  if (book.label) return book.label;
  if (book.title && book.author) return `${book.title} - ${book.author}`;
  return book.title || book.url;
}

function buildJumpUrl(book) {
  const baseUrl = book.url.split("#")[0];
  const target = book.Bookmark && book.Bookmark.Target;
  if (target && target.anchor) {
    return `${baseUrl}${target.anchor}`;
  }
  return baseUrl;
}

async function clearHistory() {
  await storage.clear();
  await render();
}

async function render() {
  const listEl = document.getElementById("list");
  const { books = [] } = await storage.get("books");

  if (!books.length) {
    listEl.textContent = 'No "Read online" links clicked yet.';
    return;
  }

  listEl.innerHTML = "";
  for (const book of books) {
    const target = book.Bookmark && book.Bookmark.Target;
    const chapterText =
      target && target.chapter
        ? `Position: ${target.chapter}`
        : "Position: Not scrolled past yet";

    const row = document.createElement("div");
    row.className = "book";

    const link = document.createElement("a");
    link.className = "book-link";
    link.textContent = getBookDisplayName(book);
    link.href = buildJumpUrl(book);

    link.addEventListener("click", async (e) => {
      e.preventDefault();
      const jumpUrl = buildJumpUrl(book);
      const scrollY =
        target && typeof target.scrollY === "number" ? target.scrollY : 0;

      const [tab] = await browser.tabs.query({
        active: true,
        currentWindow: true
      });
      await browser.tabs.update(tab.id, { url: jumpUrl });

      if (!target || !target.anchor) {
        const onUpdated = (tabId, changeInfo) => {
          if (tabId === tab.id && changeInfo.status === "complete") {
            browser.tabs.onUpdated.removeListener(onUpdated);
            browser.scripting.executeScript({
              target: { tabId: tab.id },
              func: (y) => window.scrollTo({ top: y, behavior: "instant" }),
              args: [scrollY]
            });
          }
        };
        browser.tabs.onUpdated.addListener(onUpdated);
      }
    });

    const chap = document.createElement("div");
    chap.className = "chapter";
    chap.textContent = chapterText;

    row.appendChild(link);
    row.appendChild(chap);
    listEl.appendChild(row);
  }
}

document.getElementById("clear-btn").addEventListener("click", clearHistory);
render();