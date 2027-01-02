// node web2.mjs <paths…>: after web.mjs.
//  button   type="button" on a <Button>, which is its default
//  boxes    <div className="grid gap-2"><Label htmlFor=…>…</Label>…</div> → <Labelled>, and <Field><FieldLabel htmlFor=…>…</FieldLabel>…</Field> → <FieldBox>
import { File, filesUnder, format, ts } from "./lib.mjs";
const count = {}; const inc = (k) => { count[k] = (count[k] ?? 0) + 1; }; const changed = [];
const tagOf = (f, n) => ts.isJsxElement(n) ? f.t(n.openingElement.tagName) : ts.isJsxSelfClosingElement(n) ? f.t(n.tagName) : null;
const attrsOf = (f, n) => { const o = {}; for (const a of (ts.isJsxElement(n) ? n.openingElement : n).attributes.properties) { if (!ts.isJsxAttribute(a)) return null; o[a.name.getText(f.sf)] = a.initializer ? f.t(a.initializer) : true; } return o; };
const kidsOf = (n) => (n.children ?? []).filter((c) => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces));
const asProp = (f, el) => {
  const kids = kidsOf(el);
  if (!kids.length || kids.some((k) => ts.isJsxExpression(k) && !k.expression)) return null;
  const strip = (s) => s.split("\n").map((l) => l.trim()).filter(Boolean).join(" ");
  if (kids.length === 1 && ts.isJsxText(kids[0])) { const s = strip(kids[0].text); return /["{}<>\\&]/.test(s) ? null : `"${s}"`; }
  if (kids.length === 1 && ts.isJsxExpression(kids[0])) return f.t(kids[0]);
  if (kids.length === 1) return `{${f.t(kids[0])}}`;
  return `{<>${f.text.slice(el.openingElement.getEnd(), el.closingElement.getStart(f.sf))}</>}`;
};
for (const path of filesUnder(process.argv.slice(2), /\.tsx$/)) {
  if (/components\/(ui\/|dialog-parts|choice|field-box|form\.tsx)/.test(path)) continue;
  const f = new File(path);
  const ours = /from "@\/components\/ui\/button"/.test(f.text);
  const taken = /\b(interface|type|const|function)\s+(Labelled|FieldBox)\b/.test(f.text);
  for (let i = 0; i < 4; i++) {
    f.walk((n) => {
      if (ours && ts.isJsxAttribute(n) && n.name.getText(f.sf) === "type" && f.t(n.initializer) === '"button"' && f.t(n.parent.parent.tagName) === "Button") { f.cut(n.getFullStart(), n.getEnd()); inc("button"); return; }
      if (taken || !ts.isJsxElement(n)) return;
      const t = tagOf(f, n); if (t !== "div" && t !== "Field") return;
      const a = attrsOf(f, n), kids = kidsOf(n); if (!a || kids.length < 2) return;
      const label = kids[0]; if (!ts.isJsxElement(label) || tagOf(f, label) !== (t === "div" ? "Label" : "FieldLabel")) return;
      const la = attrsOf(f, label); if (!la || Object.keys(la).join() !== "htmlFor") return;
      const l = asProp(f, label); if (!l) return;
      const from = label.getEnd(), to = n.closingElement.getStart(f.sf), rest = f.text.slice(from, to);
      if (t === "Field") {
        if (!Object.keys(a).every((k) => ["className", "key"].includes(k))) return;
        let body = rest, hint = "";
        const last = kids.at(-1);
        if (kids.length === 3 && tagOf(f, last) === "FieldDescription" && ts.isJsxElement(last) && Object.keys(attrsOf(f, last) ?? { x: 1 }).length === 0) { const h = asProp(f, last); if (h) { hint = ` hint=${h}`; body = f.text.slice(from, last.getStart(f.sf)); } }
        f.replace(n, `<FieldBox${a.key ? ` key=${a.key}` : ""} id=${la.htmlFor} label=${l}${hint}${a.className ? ` className=${a.className}` : ""}>${body}</FieldBox>`); inc("fields"); return false;
      }
      if (!Object.keys(a).every((k) => ["className", "key"].includes(k)) || !a.className || !/^"/.test(a.className)) return;
      const cls = a.className.slice(1, -1).split(" "); const gap = cls.find((c) => c === "gap-2" || c === "gap-1.5");
      if (!gap || !cls.includes("grid") || cls.some((c) => c !== gap && /^gap-/.test(c))) return;
      const extra = cls.filter((c) => c !== "grid" && c !== gap).join(" ");
      f.replace(n, `<Labelled${a.key ? ` key=${a.key}` : ""}${gap === "gap-1.5" ? " tight" : ""} id=${la.htmlFor} label=${l}${extra ? ` className="${extra}"` : ""}>${rest}</Labelled>`); inc("labelled"); return false;
    });
    if (!f.edits.length) break; f.apply();
  }
  if (f.text === f.before) continue;
  if (!taken) f.imports("@/components/field-box", ["FieldBox", "InputField", "Labelled"]);
  if (f.save()) changed.push(path);
}
format(changed);
console.log(`${changed.length} files:`, count);
