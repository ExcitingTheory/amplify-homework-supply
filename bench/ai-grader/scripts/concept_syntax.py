"""Syntactic coverage of each key idea in a student answer (spaCy, English).

For every open-ended answer and each key idea of its Claude answer key (concept + synonyms), best over the forms:
  syn_lemma   share of the form's content lemmas found among the answer's lemmas
  syn_head    the form's head word (root lemma) appears in the answer
  syn_triple  share of the form's (head, dependent) content-word relations also present in the answer, regardless of
              dependency label and direction (a single-word form counts its lemma instead)
Answer-level, against the reference: relation-overlap F1 and a role-swap flag (a verb shared with the reference whose
subject and object are reversed).

  python3 scripts/concept_syntax.py   -> out/concepts/syntax.jsonl
"""
import json
from pathlib import Path

import spacy

ROOT = Path(__file__).resolve().parent.parent
CONTENT = {"NOUN", "PROPN", "VERB", "ADJ", "ADV", "NUM"}
nlp = spacy.load("en_core_web_sm")
cache: dict[str, spacy.tokens.Doc] = {}


def parse(text: str):
    if text not in cache:
        cache[text] = nlp(text)
    return cache[text]


def lemmas(doc) -> set[str]:
    return {t.lemma_.lower() for t in doc if t.pos_ in CONTENT}


def relations(doc) -> set[frozenset]:
    """Unordered (head, child) pairs of content words, following through function words (prepositions, aux)."""
    rel = set()
    for t in doc:
        if t.pos_ not in CONTENT:
            continue
        h = t.head
        # spaCy returns a new Token object per access, so compare indexes, not identity.
        while h.i != h.head.i and h.pos_ not in CONTENT:
            h = h.head
        if h.i != t.i and h.pos_ in CONTENT:
            rel.add(frozenset((t.lemma_.lower(), h.lemma_.lower())))
    return rel


def root_lemma(doc) -> str | None:
    content = [t for t in doc if t.pos_ in CONTENT]
    if not content:
        return None
    roots = [t for t in content if t.head.i == t.i or t.head.pos_ not in CONTENT]
    return (roots or content)[0].lemma_.lower()


def roles(doc) -> set[tuple[str, str, str]]:
    out = set()
    for t in doc:
        if t.pos_ == "VERB":
            subj = [c.lemma_.lower() for c in t.children if c.dep_ in ("nsubj", "nsubjpass")]
            obj = [c.lemma_.lower() for c in t.children if c.dep_ in ("dobj", "pobj", "attr")]
            for s in subj:
                for o in obj:
                    out.add((t.lemma_.lower(), s, o))
    return out


def form_scores(form: str, ans_lem: set, ans_rel: set) -> dict:
    d = parse(form)
    fl = lemmas(d)
    fr = relations(d)
    head = root_lemma(d)
    lem = len(fl & ans_lem) / len(fl) if fl else 0.0
    tri = (len(fr & ans_rel) / len(fr)) if fr else lem
    return {"syn_lemma": lem, "syn_head": float(head in ans_lem) if head else 0.0, "syn_triple": tri}


def main():
    refs = json.loads((ROOT / "data/augment/references-claude-sonnet-5-5.json").read_text())["questions"]
    items = [json.loads(l) for l in (ROOT / "data/ground-truth.jsonl").read_text().splitlines() if l.strip()]
    items = [i for i in items if i["type"] != "word"]
    out = []
    for it in items:
        q = refs.get(it["groupId"])
        if not q:
            continue
        ans = parse(it["studentAnswer"].strip())
        ans_lem, ans_rel = lemmas(ans), relations(ans)
        concepts = []
        for c in q["set"]["concepts"]:
            forms = [c["concept"], *c.get("synonyms", [])]
            best = {"syn_lemma": 0.0, "syn_head": 0.0, "syn_triple": 0.0}
            for f in forms:
                s = form_scores(f, ans_lem, ans_rel)
                best = {k: max(best[k], s[k]) for k in best}
            concepts.append({"concept": c["concept"], **{k: round(v, 4) for k, v in best.items()}})
        ref = parse(it["expected"])
        rr, ar = relations(ref), ans_rel
        p = len(rr & ar) / len(ar) if ar else 0.0
        r = len(rr & ar) / len(rr) if rr else 0.0
        f1 = 2 * p * r / (p + r) if p + r else 0.0
        ref_roles, ans_roles = roles(ref), roles(ans)
        swap = any((v, o, s) in ans_roles for (v, s, o) in ref_roles if s != o)
        out.append({"id": it["id"], "refRelF1": round(f1, 4), "roleSwap": swap, "concepts": concepts})
    dst = ROOT / "out/concepts/syntax.jsonl"
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text("\n".join(json.dumps(o) for o in out) + "\n")
    print(f"{len(out)} answers -> {dst}; role swaps flagged: {sum(o['roleSwap'] for o in out)}")


if __name__ == "__main__":
    main()
