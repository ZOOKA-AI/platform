// A controlled site for browser acceptance: a form, a button, a dropdown, a second page.
// Deliberately plain HTML so a failure here is the browser's, not a framework's.
import { createServer } from "node:http";

const page = (
  body,
  title
) => `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${title}</title></head>
<body style="font-family:sans-serif;padding:24px"><h1 id="title">${title}</h1>${body}</body></html>`;

const routes = {
  "/": page(
    `<a id="next-zone" href="/second" style="position:absolute;left:0;top:0;width:220px;height:64px;z-index:10;display:block;background:#eef">الصفحة الثانية</a>
     <form id="form" onsubmit="event.preventDefault();document.getElementById('result').textContent='submitted:'+document.getElementById('name').value">
       <input id="name" name="name" aria-label="الاسم" autofocus />
       <select id="city" aria-label="المدينة"><option value="dxb">دبي</option><option value="auh">أبوظبي</option></select>
       <button id="go" type="submit">إرسال</button>
     </form>
     <p id="result">—</p>
     <a id="next" href="/second">الصفحة الثانية</a>
     <div style="height:2000px"></div><p id="bottom">أسفل الصفحة</p>`,
    "صفحة الاختبار"
  ),
  "/second": page(
    `<p id="done">وصلت إلى الصفحة الثانية</p><a id="back" href="/">رجوع</a>`,
    "الصفحة الثانية"
  ),
};

export function startTestSite(port = 4517, observed = null) {
  // The authenticated acceptance runner checks actual effects in the fixture.
  // Only fixed signals reach the loopback listener, never field contents.
  const probes = observed
    ? `<script>
    document.getElementById('name').addEventListener('input',event=>{
      if(event.target.value==='مرحبا')fetch('/fixture-typed');
    });
    addEventListener('scroll',()=>{
      if(scrollY>=400)fetch('/fixture-scrolled');
    });
  </script>`
    : "";
  const server = createServer((request, response) => {
    if (
      observed &&
      ["/fixture-typed", "/fixture-scrolled"].includes(request.url)
    ) {
      observed.add(request.url);
      response.writeHead(204);
      response.end();
      return;
    }
    const body =
      request.url === "/second" ? routes["/second"] : routes["/"] + probes;
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(body);
  });
  return new Promise((resolve) =>
    server.listen(port, "127.0.0.1", () => resolve(server))
  );
}

if (process.argv[1]?.endsWith("browser-test-site.mjs")) {
  await startTestSite(Number(process.env.PORT ?? 4517));
  console.log("test site listening on 4517");
}
