// node web.mjs <paths…>: the web app's shared parts in place of what they stand for, drawing the same page.
//  heads    <DialogHeader><DialogTitle>…</DialogTitle><DialogDescription>…</DialogDescription></DialogHeader> → <DialogHead>
//  buttons  <DialogFooter> with a cancel button first → <DialogButtons>
//  choices  <Select> with its trigger and items → <Choice>
//  fields   <Field> with a label, an Input and maybe a description → <InputField>, or another box → <FieldBox>
//  submits  onSubmit={(e) => { e.preventDefault(); void save(); }} → onSubmit={submits(save)}
// SKIP=heads,choices… leaves steps out.
import { File, filesUnder, format, ts } from "./lib.mjs";
const skip = (process.env.SKIP ?? "").split(",");
const count = {}; const inc = (k) => { count[k] = (count[k] ?? 0) + 1; };
const changed = [];
const tagOf = (f, n) => ts.isJsxElement(n) ? f.t(n.openingElement.tagName) : ts.isJsxSelfClosingElement(n) ? f.t(n.tagName) : null;
const attrNodes = (n) => (ts.isJsxElement(n) ? n.openingElement : n).attributes.properties;
/** name → text of its value (`true` when bare); null when there is a spread. */
const attrsOf = (f, n) => { const o = {}; for (const a of attrNodes(n)) { if (!ts.isJsxAttribute(a)) return null; o[a.name.getText(f.sf)] = a.initializer ? f.t(a.initializer) : true; } return o; };
const kidsOf = (n) => (n.children ?? []).filter((c) => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces));
const inside = (f, n) => f.text.slice(n.openingElement.getEnd(), n.closingElement.getStart(f.sf));
const only = (o, ...names) => Object.keys(o).every((k) => names.includes(k));
/** `{expr}` → expr, `"text"` → `"text"`. */
const bare = (v) => (v === true ? "true" : v.startsWith("{") ? v.slice(1, -1).trim() : v);
/** An element's children as the value of a prop: "text", {expr} or a fragment. */
const asProp = (f, el) => {
  const kids = kidsOf(el);
  if (kids.some((k) => ts.isJsxExpression(k) && !k.expression)) return null; // a comment
  if (kids.length === 0) return null;
  const strip = (s) => s.split("\n").map((l) => l.trim()).filter(Boolean).join(" ");
  if (kids.length === 1 && ts.isJsxText(kids[0])) { const s = strip(kids[0].text); return /["{}<>\\&]/.test(s) ? null : `"${s}"`; }
  if (kids.length === 1 && ts.isJsxExpression(kids[0])) return f.t(kids[0]);
  if (kids.length === 1) return `{${f.t(kids[0])}}`;
  return `{<>${inside(f, el)}</>}`;
};
const hasComment = (f, n) => /\{\/\*|\/\/ |\/\*/.test(f.t(n).replace(/(["'`])(?:\\.|(?!\1).)*\1/gs, ""));
const inForm = (f, n) => { for (let p = n.parent; p; p = p.parent) if (ts.isJsxElement(p) && tagOf(f, p) === "form") return true; return false; };
const arrow = (f, text) => text;
void arrow;
const FRAMED_HEAD = '"border-b px-6 pt-6 pb-4"', FRAMED_FOOT = '"bg-muted/30 border-t px-6 py-4"';
/** `() => close()` and `() => setX(false)` stay as they are; an attribute's value as written. */
const attr = (name, value) => (value === true ? name : `${name}=${value}`);

for (const path of filesUnder(process.argv.slice(2), /\.tsx$/)) {
  if (/components\/(ui\/|dialog-parts|choice|field-box|form\.tsx|filters\.tsx)/.test(path)) continue;
  const f = new File(path);
  const step = (name, fn) => { if (skip.includes(name)) return; for (let i = 0; i < 4; i++) { f.walk((n) => fn(n)); if (!f.edits.length) break; f.apply(); } };

  step("heads", (n) => {
    if (!ts.isJsxElement(n) || tagOf(f, n) !== "DialogHeader") return;
    const a = attrsOf(f, n), kids = kidsOf(n);
    if (!a || !only(a, "className") || (a.className && a.className !== FRAMED_HEAD) || kids.length < 1 || kids.length > 2) return;
    const [title, about] = kids;
    if (tagOf(f, title) !== "DialogTitle" || !ts.isJsxElement(title) || Object.keys(attrsOf(f, title) ?? { x: 1 }).length) return;
    if (about && (tagOf(f, about) !== "DialogDescription" || !ts.isJsxElement(about) || Object.keys(attrsOf(f, about) ?? { x: 1 }).length)) return;
    const t = asProp(f, title); if (!t || (about && kidsOf(about).length === 0)) return;
    const framed = a.className ? " framed" : "";
    f.replace(n, about ? `<DialogHead${framed} title=${t}>${inside(f, about)}</DialogHead>` : `<DialogHead${framed} title=${t} />`);
    inc("heads"); return false;
  });

  step("buttons", (n) => {
    if (!ts.isJsxElement(n) || tagOf(f, n) !== "DialogFooter") return;
    const a = attrsOf(f, n), kids = kidsOf(n);
    if (!a || !only(a, "className") || kids.length < 1 || kids.some((k) => ts.isJsxExpression(k) && !k.expression)) return;
    const framed = a.className === FRAMED_FOOT;
    const cancel = kids[0];
    if (!ts.isJsxElement(cancel) || tagOf(f, cancel) !== "Button") return;
    const c = attrsOf(f, cancel);
    if (!c || !only(c, "type", "variant", "onClick", "disabled") || !c.onClick || (c.type && c.type !== '"button"')) return;
    if (c.variant !== '"outline"' && c.variant !== '"ghost"') return;
    if (framed && c.variant !== '"ghost"') return;
    if (!c.type && inForm(f, n)) return;
    const label = asProp(f, cancel); if (!label) return;
    const out = [];
    if (framed) out.push("framed"); else if (a.className) out.push(`className=${a.className}`);
    if (!framed && c.variant === '"ghost"') out.push("quiet");
    out.push(`onCancel=${c.onClick}`);
    if (c.disabled) out.push(`locked=${c.disabled}`);
    if (label !== '"Cancel"') out.push(`cancel=${label}`);
    let rest = kids.slice(1);
    const save = rest.at(-1);
    if (save && ts.isJsxElement(save) && tagOf(f, save) === "Button") {
      const s = attrsOf(f, save);
      const ok = s && only(s, "type", "variant", "onClick", "disabled") && (!s.variant || ["\"destructive\"", "\"default\""].includes(s.variant) || /^\{[^{}]* \? "destructive" : "default"\}$/.test(s.variant));
      const submit = s?.type === '"submit"';
      if (ok && (submit ? !s.onClick : s.onClick && (s.type === '"button"' || (!s.type && !inForm(f, n))))) {
        let ks = kidsOf(save), busy;
        const spin = ks[0] && ts.isJsxExpression(ks[0]) && ks[0].expression && /^(.*) && <Loader2Icon className="animate-spin" \/>$/s.exec(f.t(ks[0].expression));
        const dis = s.disabled ? bare(s.disabled) : undefined;
        let disabled = dis, fine = true;
        if (spin) {
          busy = spin[1].trim(); ks = ks.slice(1);
          if (dis === busy) disabled = undefined;
          else if (dis?.startsWith(`${busy} || `)) disabled = dis.slice(busy.length + 4);
          else if (dis?.endsWith(` || ${busy}`) && !/&&|\?/.test(dis)) disabled = dis.slice(0, -busy.length - 4);
          else fine = false;
        }
        if (ks.some((k) => ts.isJsxExpression(k) && !k.expression) || ks.length === 0) fine = false;
        if (fine) {
          const fake = { openingElement: { getEnd: () => ks[0].getFullStart() }, closingElement: save.closingElement, children: ks };
          const text = asProp(f, fake);
          if (text) {
            if (rest.length === 1) {
              out.push(`save=${text}`);
              if (s.variant === '"destructive"') out.push("destructive"); else if (s.variant && s.variant !== '"default"') out.push(`destructive={${/^\{(.*) \? /s.exec(s.variant)[1]}}`);
              if (busy) out.push(`busy={${busy}}`);
              if (disabled) out.push(`disabled={${disabled}}`);
              if (!submit) out.push(`onSave=${s.onClick}`);
              rest = [];
            }
          }
        }
      }
    }
    if (rest.length) {
      const from = rest[0].getFullStart(), to = rest.at(-1).getEnd();
      f.replace(n, `<DialogButtons ${out.join(" ")}>${f.text.slice(from, to)}</DialogButtons>`); inc("buttonsAround");
    } else { f.replace(n, `<DialogButtons ${out.join(" ")} />`); inc("buttons"); }
    return false;
  });

  const taken = /\b(?:interface|type|const|function|import \{ Choice|, Choice\b)\s*Choice\b/.test(f.text);
  step("choices", (n) => {
    if (taken || !ts.isJsxElement(n) || tagOf(f, n) !== "Select") return;
    const a = attrsOf(f, n), kids = kidsOf(n);
    if (!a || !only(a, "value", "onValueChange", "disabled") || !a.value || !a.onValueChange || kids.length !== 2 || hasComment(f, n)) return;
    const [trigger, content] = kids;
    if (tagOf(f, trigger) !== "SelectTrigger" || !ts.isJsxElement(trigger) || tagOf(f, content) !== "SelectContent" || !ts.isJsxElement(content)) return;
    const ta = attrsOf(f, trigger), ca = attrsOf(f, content);
    if (!ta || !ca || Object.keys(ca).length || "value" in ta || "onChange" in ta || "options" in ta) return;
    const shown = kidsOf(trigger);
    if (shown.length !== 1 || tagOf(f, shown[0]) !== "SelectValue" || !ts.isJsxSelfClosingElement(shown[0])) return;
    const sv = attrsOf(f, shown[0]); if (!sv || !only(sv, "placeholder")) return;
    /** <SelectItem value=…>label</SelectItem> → `"v"` / `["v", label]`. */
    const item = (el, keyed) => {
      if (!ts.isJsxElement(el) || tagOf(f, el) !== "SelectItem") return null;
      const ia = attrsOf(f, el); if (!ia || !ia.value || !only(ia, "value", ...(keyed ? ["key"] : []))) return null;
      const k = kidsOf(el); if (!k.length) return null;
      const label = asProp(f, el); if (!label) return null;
      const v = bare(ia.value), l = bare(label);
      return v === l ? { v } : { v, l };
    };
    const parts = [];
    for (const c of kidsOf(content)) {
      const fixed = item(c, false);
      if (fixed) { parts.push(fixed.l ? `[${fixed.v}, ${fixed.l}]` : fixed.v); continue; }
      if (ts.isJsxExpression(c) && c.expression && ts.isBinaryExpression(c.expression) && c.expression.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        let right = c.expression.right; while (ts.isParenthesizedExpression(right)) right = right.expression;
        const it = item(right, false); if (!it) return;
        parts.push(`${f.t(c.expression.left)} && ${it.l ? `[${it.v}, ${it.l}]` : it.v}`); continue;
      }
      if (!ts.isJsxExpression(c) || !c.expression || !ts.isCallExpression(c.expression) || !ts.isPropertyAccessExpression(c.expression.expression) || c.expression.expression.name.text !== "map" || c.expression.arguments.length !== 1) return;
      const fn = c.expression.arguments[0]; if (!ts.isArrowFunction(fn)) return;
      let body = fn.body; while (ts.isParenthesizedExpression(body)) body = body.expression;
      const it = ts.isBlock(body) ? null : item(body, true); if (!it) return;
      const list = f.t(c.expression.expression.expression), params = fn.parameters.map((p) => f.t(p)).join(", ");
      const same = fn.parameters.length === 1 && (it.l ? `[${it.v}, ${it.l}]` : it.v) === params;
      parts.push({ spread: same ? list : `${list}.map((${params}) => ${it.l ? `[${it.v}, ${it.l}]` : it.v})`, beside: same ? list : `${list}.map((${params}) => ${it.l ? `[${it.v}, ${it.l}] as const` : it.v})` });
    }
    if (!parts.length) return;
    const options = parts.length === 1 && parts[0].spread ? parts[0].spread : `[${parts.map((p) => (p.spread ? `...${p.beside}` : p)).join(", ")}]`;
    // A setter given the value, cast or not, is the setter.
    let change = bare(a.onValueChange);
    const m = /^\(?(\w+)\)? => (set[A-Z]\w*)\((\w+)(?: as [\w<>[\]"'. |]+)?\)$/s.exec(change);
    if (m && m[1] === m[3] && !/Object\.(entries|keys)/.test(options)) change = m[2];
    const out = [`value=${a.value}`, `onChange={${change}}`, `options={${options}}`];
    if (sv.placeholder) out.push(attr("placeholder", sv.placeholder));
    if (a.disabled) out.push(attr("disabled", a.disabled));
    for (const [k, v] of Object.entries(ta)) out.push(attr(k, v));
    f.replace(n, `<Choice ${out.join(" ")} />`); inc("choices"); return false;
  });

  step("fields", (n) => {
    if (!ts.isJsxElement(n) || tagOf(f, n) !== "Field" || !/components\/ui\/field"/.test(f.text)) return;
    const a = attrsOf(f, n), kids = kidsOf(n);
    if (!a || !only(a, "className", "key") || kids.length < 2 || kids.length > 3 || hasComment(f, n)) return;
    const [label, box, hint] = kids;
    if (tagOf(f, label) !== "FieldLabel" || !ts.isJsxElement(label)) return;
    const la = attrsOf(f, label); if (!la || !only(la, "htmlFor") || !la.htmlFor) return;
    const ba = ts.isJsxElement(box) || ts.isJsxSelfClosingElement(box) ? attrsOf(f, box) : null;
    if (!ba || ba.id !== la.htmlFor) return;
    if (hint && (tagOf(f, hint) !== "FieldDescription" || !ts.isJsxElement(hint) || Object.keys(attrsOf(f, hint) ?? { x: 1 }).length)) return;
    const l = asProp(f, label), h = hint ? asProp(f, hint) : undefined;
    if (!l || h === null) return;
    const lead = [...(a.key ? [attr("key", a.key)] : []), `id=${ba.id}`, `label=${l}`, ...(h ? [`hint=${h}`] : [])];
    if (tagOf(f, box) === "Input" && ts.isJsxSelfClosingElement(box) && ba.onChange) {
      const m = /^\((\w+)\) => (.*)$/s.exec(bare(ba.onChange));
      const uses = m ? (m[2].match(new RegExp(`\\b${m[1]}\\b`, "g")) ?? []).length : 0;
      if (m && uses === 1 && m[2].includes(`${m[1]}.target.value`)) {
        const given = `${m[1]}.target.value`;
        const direct = new RegExp(`^(\\w+(?:\\.\\w+)*)\\(${m[1]}\\.target\\.value\\)$`).exec(m[2]);
        const v = direct ? direct[1] : `(value) => ${m[2].replace(given, "value")}`;
        if (direct || !/\bvalue\b/.test(m[2].replace(given, ""))) {
          const props = Object.entries(ba).filter(([k]) => k !== "id" && k !== "onChange").map(([k, x]) => attr(k, x));
          f.replace(n, `<InputField ${[...lead, ...(a.className ? [`fieldClass=${a.className}`] : []), ...props, `onValue={${v}}`].join(" ")} />`);
          inc("inputs"); return false;
        }
      }
    }
    return;
  });

  step("submits", (n) => {
    if (!ts.isJsxAttribute(n) || n.name.text !== "onSubmit" || !n.initializer || !ts.isJsxExpression(n.initializer)) return;
    const fn = n.initializer.expression;
    if (!fn || !ts.isArrowFunction(fn) || !ts.isBlock(fn.body) || fn.parameters.length !== 1 || hasComment(f, fn)) return;
    const e = f.t(fn.parameters[0].name), [stop, ...rest] = fn.body.statements;
    if (!stop || f.t(stop) !== `${e}.preventDefault();` || rest.length !== 1 || !ts.isExpressionStatement(rest[0])) return;
    const text = f.t(rest[0]).replace(/;$/, "");
    if (new RegExp(`\\b${e}\\b`).test(text)) return;
    const call = /^(?:void )?(\w+)\(\)$/.exec(text);
    const inner = /^void (.*)$/s.exec(text)?.[1] ?? text;
    f.replace(n.initializer, `{submits(${call ? call[1] : `() => ${inner}`})}`); inc("submits"); return false;
  });

  if (f.text === f.before) continue;
  f.imports("@/components/dialog-parts", ["DialogButtons", "DialogHead", "submits"], true);
  if (!taken) f.imports("@/components/choice", ["Choice"], true);
  f.imports("@/components/field-box", ["FieldBox", "InputField"]);
  if (f.save()) changed.push(path);
}
format(changed);
console.log(`${changed.length} files:`, count);
