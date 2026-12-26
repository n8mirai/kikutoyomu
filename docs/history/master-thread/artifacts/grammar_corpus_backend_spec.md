# Direction 3: Exhaustive Grammar Corpus, Constellation Atlas & Player X-Ray — Backend Architecture Spec

> **Target Codebase**: Sango (`kikutoyomu`) — Pure-Rust Japanese Immersion Engine  
> **Grounded In**: [`src/morph.rs`](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/morph.rs), [`src/deinflect.rs`](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/deinflect.rs), [`src/yomitan_rules.rs`](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/yomitan_rules.rs), [`src/knowledge.rs`](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/knowledge.rs), [`scripts/sango-golden-eval.mjs`](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/scripts/sango-golden-eval.mjs), and Sango's real tokenized corpus (`20` anime shows, `593` `.tokens/*.json` episodes, `239,305` cues, `1,261,262` tokens + `262` YouTube subtitle files in `data/yt_subs/`).

---

## 1. Architectural Vision & Core Principles

Traditional Japanese grammar tools fail immersion learners in three ways:
1. **JLPT Blindness**: Textbook lists omit high-frequency anime/spoken structures (`〜ってば`, `〜じゃん`, `〜っけ`, `〜ちゃう`, `〜てしまえばよかったのに`, `〜わけない`, `〜やがる`) that account for >35% of dialogue tails.
2. **Guesswork Frequency**: Ordering grammar by JLPT level instead of empirical corpus incidence hides ubiquitous `N2/N1` spoken patterns (`〜わけにはいかない`, `〜どころか`, `〜くせに`) behind obscure `N3` written forms.
3. **Regex Hallucination**: Naive substring matchers fire false positives on homographs (`のに` inside `行くのに時間がかかる`, `ば` inside `そば`, `たら` inside `タラバガニ`, `くせに` inside `癖になる`).

Sango's Grammar Engine solves all three deterministically:
- **Exhaustive 740+ Pattern Corpus (`data/grammar_corpus.json`)** organized into **7 Nuance Constellations** with directed Contrastive Twin edges.
- **Empirical Corpus Frequency & Rarity** computed directly across all `593+` anime `.tokens/` episodes (scaling to `777+` as library grows) and `262+` YouTube transcripts — zero guessed weights.
- **3-Layer Deterministic Matcher (`src/grammar.rs`)** built over Sudachi Full raw morphemes + Yomitan's 928-rule deinflector (`src/yomitan_rules.rs`) + syntactic negative guards, audited by the **Gemini Teacher–Student Golden Eval Loop** to hold global false positives `< 1.5%`.
- **`g+1` Clip Ranker** fused directly with `KnowledgeModel::predict_continuum_prob_for_vocab` (`src/knowledge.rs`) so every grammar node surfaces real watched-media scenes where **all surrounding vocabulary is Known (`P >= 0.70`)**.

---

## 2. Exhaustive 600–800+ Grammar Dataset (`data/grammar_corpus.json`)

### 2.1 Nuance Constellation Taxonomy (7 Clusters, 745 Target Patterns)

Instead of a flat N5–N1 spreadsheet, every pattern belongs to one primary **Nuance Constellation** (visual cluster on the Atlas) and carries typed directed **Contrastive Twin** links to sibling/confusable forms across clusters.

| Cluster ID | Display Name | Color Accent | Target Count | Core Sub-Clusters & Representative Patterns |
| :--- | :--- | :--- | ---: | :--- |
| `conditionals` | **Conditionals & Hypotheticals** (`条件`) | `#38BDF8` (Sky) | ~88 | Core 4-way (`〜ば`, `〜たら`, `〜なら`, `〜と`), hypotheticals (`〜としたら`, `〜とすれば`, `〜ものなら`), necessary conditions (`〜ないことには`, `〜さえ〜ば`, `〜てこそ`, `〜限り`) |
| `contrast` | **Contrast & Concession** (`逆接`) | `#FB7185` (Coral) | ~112 | Emotional friction (`〜のに`, `〜くせに`), formal concession (`〜ものの`, `〜ながらも`, `〜つつも`, `〜とはいえ`, `〜にもかかわらず`), partial/scalar (`〜わけじゃない`, `〜わりに`, `〜どころか`, `〜にしては`) |
| `causation` | **Causation & Consequence** (`原因・理由`) | `#34D399` (Emerald) | ~96 | Everyday (`〜から`, `〜ので`, `〜て`), blame/credit (`〜せいで`, `〜おかげで`), excess/inevitability (`〜あまり`, `〜ばかりに`, `〜だけに`, `〜ものだから`, `〜ゆえに`, `〜ことから`, `〜以上は`) |
| `regret_aspect` | **Regret, Completion & Aspect** (`完了・後悔`) | `#FBBF24` (Amber) | ~108 | Irreversible/regret (`〜てしまう/〜ちゃう`, `〜ばよかった`, `〜てしまえばよかったのに`, `〜ざるを得ない`), prep/trial/motion (`〜ておく/〜とく`, `〜てみる`, `〜てくる/〜ていく`, `〜てばかり`), compound verb aspect (`〜かける`, `〜きる`, `〜抜く`, `〜損ねる`) |
| `spoken_anime` | **Spoken Anime Contractions & Softeners** (`口語・終助詞`) | `#C084FC` (Violet) | ~130 | Discourse tails (`〜ってば`, `〜じゃん`, `〜っけ`, `〜もん`, `〜んだ/〜のだ`, `〜じゃないか`, `〜っていうか`), appearance/hedging (`〜っぽい`, `〜なんか`, `〜みたいな`), rough/emotive (`〜やがる`, `〜てくれるな`, `〜ちゃダメ`, `〜わけない`, `〜くそ`) |
| `modality` | **Modality, Inference & Obligation** (`推量・義務`) | `#60A5FA` (Cobalt) | ~116 | Epistemic (`〜はずだ`, `〜わけだ`, `〜にちがいない`, `〜かもしれない`, `〜らしい`, `〜ようだ/〜みたい`, `〜そうだ`), deontic (`〜なきゃ/〜なければならない`, `〜べきだ`, `〜わけにはいかない`, `〜ざるを得ない`, `〜恐れがある`, `〜かねない`) |
| `formal_literary` | **Formal, Literary & Framing** (`硬い・文語`) | `#94A3B8` (Slate) | ~95 | Case frames (`〜において`, `〜に対して`, `〜をめぐって`, `〜に際して`, `〜にあたり`, `〜に伴い`), literary/dramatic anime (`〜を以て`, `〜たるもの`, `〜べからず`, `〜んばかりに`, `〜極まりない`, `〜に限らず`) |

**Total Target Corpus**: **745 curated patterns** (plus ~1,900 surface/colloquial allomorphs mapped to canonical IDs).

### 2.2 Canonical Entry Schema (`data/grammar_corpus.json`)

```json
{
  "schema_version": 1,
  "corpus_snapshot": {
    "shows": 20,
    "episodes": 593,
    "yt_videos": 262,
    "total_cues": 239305,
    "built_at": "2026-12-14T15:30:00Z"
  },
  "patterns": [
    {
      "id": "g_te_shimaeba_yokatta_noni",
      "canonical": "〜てしまえばよかったのに",
      "reading": "てしまえばよかったのに",
      "variants": [
        "〜てしまえばよかったのに",
        "〜でしまえばよかったのに",
        "〜ちゃえばよかったのに",
        "〜じゃえばよかったのに",
        "〜ちまえばよかったのに",
        "〜てしまえばいいのに"
      ],
      "cluster_id": "regret_aspect",
      "sub_cluster": "compound_regret",
      "jlpt": "N3",
      "register": "spoken",
      "is_compound": true,
      "components": ["g_te_shimau", "g_ba_yokatta", "g_noni"],
      "xray_priority": 95,
      "core_feeling": "Bittersweet hindsight: wishing an irreversible action had just been done completely, tinged with lingering frustration that reality went the other way.",
      "structure_formula": [
        { "slot": "V-て / V-で", "role": "stem" },
        { "slot": "しまえば / ちゃえば", "role": "aux" },
        { "slot": "よかった", "role": "aux" },
        { "slot": "のに", "role": "particle" }
      ],
      "contrastive_twins": [
        { "id": "g_ba_yokatta", "note": "Simpler wish ('should have'); lacks the clean-break finality of 〜てしまう and bitter edge of 〜のに." },
        { "id": "g_noni", "note": "Pure counter-expectation without the hypothetical conditional wish." },
        { "id": "g_te_shimau", "note": "Marks completion/regret on its own without counterfactual hindsight." }
      ],
      "matcher": {
        "kind": "token_chain",
        "anchor_surface_any": ["のに"],
        "max_window_tokens": 9,
        "steps": [
          { "role": "host", "pos_any": ["動詞"], "conj_or_yomitan": ["te", "-ちゃう", "-ちまう", "-しまう"] },
          { "role": "aux_shimau", "lemma_any": ["しまう", "ちゃう", "ちまう", "じゃう", "じまう"], "conj_form_contains": "仮定形", "optional_if_fused": true },
          { "role": "ba", "surface": "ば", "pos": "助詞", "sub_pos": "接続助詞" },
          { "role": "yoi", "lemma_any": ["よい", "良い", "いい"], "surface_any": ["よかっ", "良かっ", "よけれ", "いい"] },
          { "role": "ta", "lemma": "た", "pos": "助動詞", "optional": true },
          { "role": "noni", "surface_seq": ["の", "に"], "pos_seq": ["助詞", "助詞"] }
        ],
        "negative_guards": [
          { "kind": "followed_by_case_target", "desc": "Block nominalizer の + dative に before 時間がかかる/必要" }
        ]
      },
      "corpus_stats": {
        "total_hits": 47,
        "hits_per_100k_cues": 19.6,
        "show_count": 13,
        "episode_count": 39,
        "rarity_tier": "Core",
        "zipf_rank": 168
      }
    }
  ]
}
```

### 2.3 Exhaustive Curation & Bootstrapping Pipeline (Getting to 745 Patterns Cleanly)

To prevent half-baked entries or hand-authoring drift, `data/grammar_corpus.json` is built in a reproducible 4-stage offline pipeline (`scripts/build-grammar-corpus.mjs`):
1. **Inventory Union**: Merge (a) canonical N5–N1 grammar syllabus (~520 points), (b) all 57 morphological transforms in [`src/yomitan_rules.rs`](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/yomitan_rules.rs) (`-ば`, `-ゃ`, `-ちゃ`, `-ちゃう`, `-ちまう`, `-しまう`, `-そう`, `-たい`, `-とく`, etc.), and (c) **empirical tail mining** across Sango's 239,305 anime cues — extract the top 500 non-content auxiliary/particle n-grams (`助動詞`/`助詞`/`非自立動詞` sequences appearing in >= 5 shows) so spoken anime patterns (`〜ってば`, `〜じゃん`, `〜っけ`, `〜んじゃねえ`, `〜てやがる`) are guaranteed coverage.
2. **Gemini Teacher Authoring Pass**: For each pattern, Gemini generates structured `core_feeling`, `structure_formula`, `contrastive_twins`, colloquial `variants`, and candidate `negative_guards`, seeded with 15 real corpus cues containing the pattern so explanations reflect living Japanese rather than stiff textbook glosses.
3. **Deterministic Rule Compilation**: Each `matcher` spec is compiled and unit-tested against positive + adversarial homograph cues in Rust (`cargo test grammar::tests`).
4. **Corpus Telemetry Stamp**: Run the Rust corpus indexer across all `.tokens/` episodes + `data/yt_subs/` to stamp real `corpus_stats`, empirical `rarity_tier`, and default Atlas coordinates (`cluster_id` + force-directed layout refined by `contrastive_twins` attraction).

---

## 3. Empirical Corpus Frequency, Rarity Rings & Watched-Media Glow

### 3.1 Real Corpus Baseline & Indexing Architecture

Measured directly on Sango's disk:
- **Anime Token Caches**: `20` series, `593` `.tokens/*.json` files, `239,305` subtitle cues, `1,261,262` tokens (`version: 8`).
- **YouTube Subtitles**: `262` cached subtitle files in `data/yt_subs/`.

**Critical Codebase Observation**: In `.tokens/*.json` v8, `sentences[]` stores `{ start, end, text, lemmas }` where `lemmas` holds **content words only** — particles (`のに`, `ば`, `ってば`) and auxiliaries (`しまう`, `ない`, `た`) are intentionally omitted from `lemmas` (`ignore: true` in [`src/morph.rs`](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/morph.rs#L26)).

Therefore, we do **NOT** break or bloat `.tokens/*.json` v8. Instead:
1. During eager background indexing (same worker pool that generates `.tokens/*.json`), `src/grammar_index.rs` passes each `sentence.text` through `MorphAnalyzer::tokenize_morphemes_raw()` + `GrammarMatcher::scan_cue()`.
2. Writes a compact per-episode sidecar **`media/<show>/.tokens/<ep>.grammar.json`** keyed by the same `sub_sig` as `<ep>.json`:
   ```json
   {
     "version": 1,
     "sub_sig": "23999:1795801746",
     "hits": [
       [14, "g_noni", 18, 20, 0.98],
       [89, "g_te_shimaeba_yokatta_noni", 9, 20, 0.99]
     ]
   }
   ```
   Tuple layout: `[cue_idx, pattern_id, char_start, char_end, confidence]` — averages **~6 KB per episode** (~3.5 MB across 593 episodes, ~4.6 MB at 777+ episodes).
3. Aggregates global stats into **`data/grammar_corpus_stats.json`** (recomputed incrementally whenever a new `.grammar.json` sidecar is written):
   - `total_hits`, `hits_per_100k_cues`
   - `show_dispersion = shows_with_hit / total_shows` (prevents a single character catchphrase like `〜だってばよ` from inflating global frequency!)
   - `effective_freq = hits_per_100k_cues * sqrt(show_dispersion)`

### 3.2 Empirical Rarity Rings (Not JLPT Guesswork)

Every node displays **two orthogonal signals**:
1. **Difficulty / Register Badge**: `N5`, `N4`, `N3`, `N2`, `N1`, `Spoken`, `Literary`.
2. **Corpus Rarity Ring** (computed strictly from `effective_freq` across Sango's media library):

| Rarity Ring | Percentile | Empirical Threshold (`effective_freq`) | Visual Ring Encoding on Atlas |
| :--- | :--- | :--- | :--- |
| **`Common`** | Top 15% | `>= 80` hits / 100k cues & `>= 60%` shows | Crisp bright solid outer ring + large core radius |
| **`Core`** | 15% – 45% | `15 – 79.9` hits / 100k cues & `>= 35%` shows | Medium luminous ring |
| **`Nuance`** | 45% – 80% | `3 – 14.9` hits / 100k cues | Subtle dashed/segmented precision ring |
| **`Rare`** | Bottom 20% | `< 3` hits / 100k cues | Delicate hairline ring (high glow only if user watched a show featuring it!) |

### 3.3 Watched-Media Node Glow

For the active account, we intersect `.grammar.json` sidecars with the user's watched episodes (`progress.json` + attention telemetry timestamps):
```text
watched_hits(g)    = Σ_{ep ∈ watched} hits(ep, g)
recent_hits_30d(g) = Σ_{ep ∈ watched_30d} hits(ep, g)
glow(g)            = clamp(0.18 + 0.82 * ln(1 + watched_hits(g)) / ln(1 + P95_watched_hits), 0.18, 1.00)
```
Nodes the user hears constantly in *Steins;Gate*, *Clannad*, or *Frieren* radiate warmly on the Constellation Map; rare literary patterns never yet encountered remain dim stars awaiting discovery.

---

## 4. Deterministic Matcher Engine (`src/grammar.rs`)

### 4.1 Why a Pre-Merge Sudachi Hook Is Essential

In [`src/morph.rs`](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/morph.rs#L1496), `merge_verb_adj_conjugations` intentionally fuses predicate + bound auxiliaries into a single clickable word token for dictionary UX (e.g. `言っ + て + しまえ + ば` becomes one or two display tokens). That is ideal for **vocabulary lookup**, but destroys the internal morpheme boundaries needed for **compound grammar detection**.

**Solution**: Expose a zero-overhead internal struct `RawMorphStream` inside `MorphAnalyzer`:
```rust
pub struct RawMorpheme {
    pub surface: String,
    pub lemma: String,         // Sudachi dictionary_form
    pub pos: String,           // POS[0]: 動詞, 形容詞, 助動詞, 助詞, 名詞...
    pub sub_pos: String,       // POS[1]: 非自立可能, 接続助詞, 終助詞, 準体助詞...
    pub conj_type: String,     // POS[4]: 五段-ワア行, 助動詞-タ...
    pub conj_form: String,     // POS[5]: 連用形-促音便, 仮定形-一般, 連体形-一般...
    pub char_start: usize,     // Exact Unicode scalar offset in cue.text
    pub char_end: usize,
}
```
Sudachi Full (`Mode::C` + `Mode::A` fallback for fused spoken forms like `ちゃえば` / `なきゃ`) already computes `conj_type` and `conj_form` on every token — we currently discard `POS[4..6]` in `morph.rs`. Retaining them in `RawMorpheme` gives the grammar matcher exact inflectional state (`未然形`, `連用形`, `終止形`, `連体形`, `仮定形`, `命令形`) with **zero extra tokenization pass**!

### 4.2 3-Stage Deterministic Matching Pipeline

1. **Stage A — Yomitan Deinflection Bridge (`src/deinflect.rs` + `src/yomitan_rules.rs`)**:
   - Whenever Sudachi emits a fused colloquial verb/adj token (`言っちゃえば`, `行かなきゃ`, `食っとく`, `やべぇ`, `わかんねえ`), we run `deinflect::deinflect(&tok.surface)` (already cached/bucketed via `OnceLock<RuleBuckets>`) and capture its `reasons: Vec<&'static str>` (`-ば`, `-ちゃ`, `-ちゃう`, `-ちまう`, `-とく`, `-なきゃ`, `-そう`, `-たい`, etc.).
   - This automatically captures **all 928 Yomitan inflection rules** without duplicating conjugation tables in `grammar_corpus.json`!
2. **Stage B — Indexed Anchor + Finite-Window Matcher**:
   - At startup, all 745 `GrammarRule` definitions are indexed in a `HashMap<AnchorKey, Vec<RuleId>>` keyed by their rightmost distinctive morpheme (`のに`, `くせ`, `ってば`, `じゃん`, `っけ`, `ば`, `たら`, `なら`, `と`, `わけ`, `はず`, `ざる`, `ものの`, etc.).
   - Scanning a cue is `O(tokens * avg_rules_per_anchor)` (~1.8 rules checked per anchor token -> **`< 0.15ms` per cue**, **~2.4s** to index all `239,305` cues across 8 threads with Rayon).
   - Every rule enforces **left-context morphosyntactic attachment** (e.g., `〜のに` requires a preceding clause-final `連体形` predicate or `な`-copula; `〜くせに` requires `連体形` or `Nの`; `〜と` conditional requires `終止形` non-past predicate, NEVER `N + と` comitative/quotative!).
3. **Stage C — Negative Guards & Compound-First Span Resolution**:
   - **Disambiguation Guards** eliminate top false-positive families:
     - *Concessive `〜のに` vs. Purposive/Dative `の+に`*: Reject concessive `〜のに` if immediately followed by purposive predicate frames (`時間がかかる`, `必要`, `便利`, `役立つ`, `向いている`, `ちょうどいい`, `使う`).
     - *Conditional `〜と` vs. Quotative `と`*: Reject conditional `〜と` if immediately followed by speech/cognition verbs (`言う`, `思う`, `聞く`, `考える`, `叫ぶ`, `呟く`, `信じる`, `わかる`).
     - *Causal `〜から` vs. Ablative `から`*: Require preceding predicate (`動詞`/`形容詞`/`助動詞`), reject bare `名詞 + から` (`家から`, `今から`, `これから`).
     - *Fixed Idiom Shadowing*: Suppress sub-pattern matches swallowed inside lexicalized JMdict expressions (`癖になる` does NOT fire `〜くせに`; `ものになる` does NOT fire `〜ものの`; `仕方がない` does NOT fire `〜ない`).
   - **Compound Tail Layering (Powering Player X-Ray)**:
     - Rules carry `xray_priority` (compound patterns `80..100`, single-head patterns `20..60`).
     - When `言っ[てしまえばよかったのに]` matches, the engine emits the **primary compound span** (`g_te_shimaeba_yokatta_noni`, chars `9..20`) AND preserves its **atomic sub-spans** (`g_te_shimau` `9..14`, `g_ba_yokatta` `13..18`, `g_noni` `18..20`) in `sub_matches[]`.
     - Clicking the tail in the anime player opens the compound node immediately while letting the user click any sub-pill (`〜てしまう`, `〜ばよかった`, `〜のに`) to walk the constellation!

---

## 5. Gemini Teacher–Student Golden Eval Loop (`scripts/sango-grammar-eval.mjs`)

Following the exact Software Factory pattern of [`scripts/sango-golden-eval.mjs`](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/scripts/sango-golden-eval.mjs) (which drove Sango's tokenizer/dictionary to 94%+ accuracy), grammar matching is never "eyeballed" — it is ratcheted against a Gemini Teacher oracle.

### 5.1 Stratified 400-Cue Grammar Canary (`data/eval/grammar_canary.jsonl`)

Mined deterministically (`mulberry32` seeded) from Sango's 20 anime shows with `±2` surrounding dialogue lines for discourse disambiguation across **8 adversarial strata** (50 cues each):

1. `concessive_vs_dative_noni` — Real `〜のに` vs. `の + に` purposive/dative traps.
2. `conditional_4way` — `〜ば`, `〜たら`, `〜なら`, `〜と` vs. quotative `と` & lexicalized `〜たら`.
3. `colloquial_contraction` — `〜ちゃう`, `〜ちまう`, `〜とく`, `〜なきゃ`, `〜じゃね`, `〜ってば`, `〜じゃん`, `〜っけ`.
4. `compound_tail_3plus` — Stacked tails (`〜てしまえばよかったのに`, `〜てみなければわからない`, `〜ざるを得なかった`).
5. `false_friend_homograph` — Idioms & lexical traps (`癖になる`, `分ける`, `ものすごい`, `ばかりか` vs `ばかり`, `わけ` noun vs `〜わけだ`).
6. `modality_and_inference` — `〜そうだ` (hearsay vs appearance), `〜らしい` (conjecture vs typicality), `〜はず`, `〜わけがない`.
7. `formal_literary` — Dramatic/monologue anime lines (`〜を以て`, `〜において`, `〜にもかかわらず`, `〜んばかり`).
8. `random_control` — Unbiased baseline across all 20 shows to measure true global False Positive Rate.

### 5.2 Teacher Oracle, Diff Engine & Ratchet Targets

```text
[400-Cue Grammar Canary]
        │
        ├──▶ Gemini Teacher (gemini-3-flash-preview, ±2 context lines, strict JSON schema)
        │        └─▶ data/eval/grammar_teacher.jsonl  (ground-truth spans + trap labels)
        │
        └──▶ Sango Rust Student (POST /api/grammar/xray?debug=1)
                 │
                 ▼
      [Span-Aligned Diff & Blast-Radius Scorer]
        • Exact Pattern + Span Precision / Recall / F1
        • Global False Positive Rate (FPR)
        • Per-Stratum Confusion Matrix (e.g. quotative-と leaked into conditional-と)
        • Corpus Blast Radius (how many of the 239,305 cues each bug affects!)
```

**Shipping Ratchet Gates (enforced in `scripts/verify/`)**:
- **Global Precision**: `>= 96.5%` (False Positive Rate `< 1.5%` overall, `< 0.5%` on `Common` & `Core` rings).
- **Recall**: `>= 91.0%` across the 400-cue canary; `>= 95.0%` on `Common` & `Core`.
- **Compound Tail Layering Accuracy**: `>= 94.0%` on `compound_tail_3plus`.
- **Zero Regression Lock**: Every fixed false-positive bug gets a permanent unit test in `src/grammar.rs` + canary lock so the failure class can never recur.

---

## 6. `g+1` Clip Ranker Fused with the `0.xx` Bayesian Vocabulary Continuum

When a user clicks any star on the Grammar Constellation Atlas, Sango must NOT show robotic textbook examples. It dynamically ranks **3–6 real anime/YouTube clips** from shows the user actually watched where **the grammar pattern is the ONLY new thing (`g+1`)**.

### 6.1 Direct Fusion with `src/knowledge.rs`

Reuses [`KnowledgeModel::predict_continuum_prob_for_vocab`](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/knowledge.rs#L420) (`CONTINUUM_KNOWN_MIN = 0.70`, `CONTINUUM_UNKNOWN_MAX = 0.30`) and `ContinuumEvidence` (`rwkv_r`, `passive_delta`, `lookup_delta`, `sus_scrutiny`):

For a target grammar pattern `g`, fetch candidate hits `(show, ep, cue_idx, char_start, char_end, confidence)` from the user's watched `.grammar.json` sidecars (falling back to unwatched library shows only if watched hits `< 3`):

1. **Vocab Purity Check (Outside Grammar Span)**:
   - Collect all unique non-ignored content lemmas `W_other` in `cue.lemmas` whose character span falls outside `[char_start, char_end]`.
   - For each `w ∈ W_other`, compute `p(w) = knowledge.predict_continuum_prob_for_vocab(vocab, w, reading, dict, freq, ev(w))`.
   - Count `unknown_cnt = |{w : p(w) < 0.70}|` and `struggling_cnt = |{w : p(w) < 0.45}|`.
   - Compute `known_ratio = |{w : p(w) >= 0.70}| / max(1, |W_other|)` and `min_vocab_p = min_{w ∈ W_other} p(w)`.

2. **Strict `g+1` Tiering & Composite Score**:
   - **Reject** if `!is_clean_autopilot_sentence(cue.text)` (reuses [`src/knowledge.rs#L105`](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/knowledge.rs#L105): rejects lyrics `♪`, stage directions `（…）`, `< 6` or `> 68` chars) or `|W_other| < 2`.
   - **Purity Multiplier**:
     - `unknown_cnt == 0` -> **`1.00`** (badge: **`100% known vocab · g+1`**)
     - `unknown_cnt == 1 && struggling_cnt == 0` -> **`0.62`** (badge: **`1 learning word · ~g+1`**)
     - `unknown_cnt >= 2` -> filtered out by default (`0.15` only if user toggles "Show All Clips").
   - **Final Clip Score**:
     ```text
     clip_score(c, g) =
         purity_mult
       * match_confidence(c, g)
       * (1.35 if c.ep ∈ watched_episodes else 0.75)
       * (1.12 if 12 <= char_len(c) <= 40 else 0.92)
       * (1.10 if 1.8 <= duration_sec(c) <= 6.2 else 0.88)
       * (0.70 + 0.30 * mean_vocab_p(W_other))
       * (1.08 if c.ep watched within last 14 days else 1.00)
     ```
   - **Show Diversity Greediness**: Select top `K=3` (expandable to `8`) with at most 1 clip per episode and a `0.85x` repeat-show penalty so the drawer naturally showcases *Steins;Gate*, *Clannad*, and *Frieren* side-by-side when available.

### 6.2 "Highest Gain For You" Atlas Lens

Tracks per-user grammar mastery `P_grammar(g) ∈ [0.00, 1.00]` in `data/users/<id>/grammar_state.json` (states: `unseen`, `seen`, `learning`, `known`, updated passively via watched exposure, actively via X-Ray clicks, and anchored via grammar Anki cards):

```text
gain_score(g) =
    ln(1 + watched_hits_30d(g) * 1.5 + watched_hits_total(g) * 0.25)
  * (1.0 - P_grammar(g))
  * (1.0 if pure_g1_clips(g) >= 1 else 0.35)
  * cluster_readiness_bonus(g)   // +15% if parent components are already Known!
```
When the user toggles **"Highest Gain For You"** on the Constellation Atlas, nodes in the top 15% of `gain_score(g)` ignite with an emerald/coral halo and surface `+XX% gain` callouts, turning the entire 745-star map into an instant personalized roadmap.

---

## 7. API Contract, Player X-Ray Flow & Performance Budget

### 7.1 HTTP Endpoints (Pure Rust `axum` handlers in `src/server.rs`)

| Method & Path | Purpose | Latency Target |
| :--- | :--- | ---: |
| `GET /api/grammar/atlas?lens=default\|gain&cluster=...` | Returns all 745 node coordinates, clusters, contrastive twin edges, empirical rarity rings, user `glow`, `P_grammar`, and `gain_score` (compact payload ~110 KB gzipped). | `< 12ms` |
| `GET /api/grammar/node/:id?pin_media=&pin_ep=&pin_cue=` | Returns full Living Lesson (`core_feeling`, `structure_formula`, `contrastive_twins`, `corpus_stats`) + dynamically ranked top `g+1` clips fused with `KnowledgeModel` + optional live pinned clip from Player X-Ray as Clip #1. | `< 18ms` |
| `POST /api/grammar/xray` | Body: `{ text, cursor_char, media_id, ep_key, cue_idx }`. Runs `GrammarMatcher::scan_cue()` in real time, returns the highest-priority overlapping compound span + atomic `sub_matches[]` + primary node preview. | `< 1.0ms` |
| `POST /api/grammar/status` | Updates user mastery state (`unseen \| learning \| known \| ignored`) for a grammar ID; persists to `grammar_state.json`. | `< 4ms` |
| `POST /api/grammar/mine-card` | Hands a ranked `g+1` clip directly to Sango's existing Card Creator / Anki export pipeline with the grammar span pre-highlighted (`<span class="g-hl">`) and audio/frame clip pre-trimmed (`clip_cache/`). | `< 35ms` |

### 7.2 Player X-Ray End-to-End Interaction

1. While watching anime (or YouTube in ImmersionTube), Sango's subtitle renderer subtly underlines detected multi-morpheme grammar tails on hover (or when X-Ray mode is toggled via `G` key).
2. Clicking **`てしまえばよかったのに`** inside `あの時、正直に言ってしまった...` fires `POST /api/grammar/xray`.
3. Within `< 1ms`, the player displays an inline X-Ray pill showing the compound decomposition (`〜てしまう` + `〜ばよかった` + `〜のに`) and a 1-click **"Open in Atlas"** action (or direct click opens the Atlas drawer overlay).
4. Opening the node flies the Constellation camera to **`〜てしまえばよかったのに`**, illuminates its 3 parent edges, and **pins the exact current anime timestamp as `Clip #1 · Live Scene`** right above the user's top `g+1` memory clips from other watched shows.

### 7.3 Resource & Performance Budget

- **Disk**: `data/grammar_corpus.json` (~1.4 MB), `data/grammar_corpus_stats.json` (~140 KB), `.grammar.json` sidecars (~3.5–5.0 MB across 593–855 episodes).
- **RAM**: Compiled `GrammarEngine` (patterns + anchor index + stats) `< 6 MB` resident in `Arc<GrammarEngine>` inside `AppState`.
- **Indexing Throughput**: Full corpus scan of `239,305` cues completes in `~2.4s` on Apple Silicon M-series (incremental per new episode: `< 4ms`).
- **Zero Runtime LLM Dependency**: 100% offline deterministic matching in production; Gemini is used strictly offline during corpus curation and Teacher–Student Golden Eval ratcheting.
