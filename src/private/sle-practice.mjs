/**
 * Local-only SLE-oriented French practice track for Private (GC-SLE checklist 5.1, Path A).
 *
 * Distinct from the frozen H9 twelve-lesson starter set: this module never feeds
 * bundle.lessons and never touches the signed fixture. 100% original items
 * authored for OmniScope (no PSC questions or audio copied; no cross-repo copy).
 * Aligned to public PSC skill formats and TBS C-level descriptors (canada.ca,
 * checked 2026-12-31). Pure data + pure reducer/grader; zero DOM/storage/network.
 */

import { SLE_EN_STRINGS, SLE_FR_STRINGS } from './practice-strings.mjs';

const CREDIT =
  'OmniScope original SLE-oriented French practice item (author-reviewed only; independent linguistic review NOT_RUN)';

const RAW_ITEMS = [
  // ---- Lecture (Reading C format: fill-in-the-blank + question about text) ----
  {
    id: 'st_le_a1',
    strand: 'lecture',
    level: 'A',
    kind: 'cloze',
    context: 'Note de connexion au portail interne',
    prompt: '« Pour accéder au portail des employés, veuillez saisir votre mot de ______. »',
    options: ['passe', 'passeport', 'passage', 'passer'],
    answer: 0,
    explain: 'Fixed compound noun "mot de passe" (password); the other options do not form that term.',
  },
  {
    id: 'st_le_b1',
    strand: 'lecture',
    level: 'B',
    kind: 'question',
    context:
      'Courriel interne\nLe bureau de la bibliothèque centrale sera fermé lundi pour inventaire. Les retours de documents sont reportés au mardi sans pénalité.',
    prompt: 'Quelle est l’idée principale de ce courriel ?',
    options: [
      'La bibliothèque sera fermée lundi et le délai de retour est prolongé sans pénalité.',
      'La bibliothèque fermera définitivement lundi.',
      'Les documents devront être retournés avant lundi.',
      'Les pénalités de retard augmentent à partir de mardi.',
    ],
    answer: 0,
    explain:
      'Main idea combines Monday closure with the relaxed return deadline; penalty-free extension contradicts both urgency and higher-fine distractors.',
  },
  {
    id: 'st_le_b2',
    strand: 'lecture',
    level: 'B',
    kind: 'question',
    context:
      'Note de service\nLes demandes de congé pour le trimestre d’été doivent être soumises avant le 15 avril. Les demandes tardives ne sont acceptées qu’en cas de force majeure et nécessitent l’approbation du directeur adjoint.',
    prompt: 'Quelle condition s’applique à une demande présentée le 20 avril ?',
    options: [
      'Elle est systématiquement acceptée par un adjoint.',
      'Elle exige un motif de force majeure et l’approbation du directeur adjoint.',
      'Elle est automatiquement refusée sans exception possible.',
      'Il suffit de prévenir un collègue de service.',
    ],
    answer: 1,
    explain:
      'A 20 April request is late, so both cumulative conditions in the second sentence apply ("et" links force majeure and deputy-director approval).',
  },
  {
    id: 'st_le_c1',
    strand: 'lecture',
    level: 'C',
    kind: 'question',
    context:
      'Extrait de rapport d’évaluation\nLe programme de subventions a atteint ses objectifs de distribution en six mois. Cependant, les données recueillies proviennent presque exclusivement des organismes urbains, ce qui limite la portée des conclusions quant à l’accès des collectivités éloignées.',
    prompt: 'Quelle nuance méthodologique l’auteur souligne-t-il ?',
    options: [
      'Les objectifs de distribution du programme n’ont pas été atteints.',
      'Le résultat mesuré en milieu urbain ne suffit pas à conclure à une accessibilité pour les collectivités éloignées.',
      'Les organismes urbains ont reçu moins que leur part prévue.',
      'Les données urbaines sont entièrement invalides et doivent être jetées.',
    ],
    answer: 1,
    explain:
      'C target (fine point of scope): reaching distribution targets is not disputed, but sampling limited to urban bodies bounds what can be concluded for remote communities ("limite la portée", not "invalide").',
  },
  {
    id: 'st_le_c2',
    strand: 'lecture',
    level: 'C',
    kind: 'cloze',
    context: 'Extrait d’un avis argumentatif',
    prompt:
      '« La proposition semble acceptable sur le papier ; ______, sa mise en application exigerait une refonte complète de la législation. »',
    options: ['or', 'donc', 'car', 'en effet'],
    answer: 0,
    explain:
      'Coordinating conjunction "or" marks an argumentative turn introducing an objection or qualification after a concession; the other three all express consequence or cause, which would not fit the contrast here.',
  },
  {
    id: 'st_le_c3',
    strand: 'lecture',
    level: 'C',
    kind: 'question',
    context:
      'Extrait d’une lettre officielle\nNous ne pouvons qu’approuver le principe de la démarche ; toutefois, notre accord, loin d’être unanime, ne porte que sur la phase pilote.',
    prompt: 'Quelle est la position exacte exprimée par cette lettre ?',
    options: [
      'L’auteur rejette le projet dans son ensemble, y compris son principe.',
      'L’auteur approuve le principe mais restreint expressément son accord à la phase pilote, sans l’ériger en consensus unanime.',
      'L’auteur annonce un accord unanime sur la totalité du projet.',
      'L’auteur demande l’arrêt immédiat de la phase pilote.',
    ],
    answer: 1,
    explain:
      'Two qualifiers constrain the approval: scope limited to the pilot phase ("ne porte que sur") and non-unanimity ("loin d’être unanime"); "ne pouvons qu’approuver" affirms approval of the principle.',
  },

  // ---- Écrit (Written expression C format: fill-in-the-blank + error identification) ----
  {
    id: 'st_ec_a1',
    strand: 'ecrit',
    level: 'A',
    kind: 'cloze',
    context: '',
    prompt: '« Les dossiers ______ conservés pendant cinq ans. »',
    options: ['sont conservés', 'est conservé', 'sont conservé', 'est conservés'],
    answer: 0,
    explain:
      'Passive voice with "être" and past-participle agreement: plural subject "les dossiers" requires "sont conservés".',
  },
  {
    id: 'st_ec_b1',
    strand: 'ecrit',
    level: 'B',
    kind: 'cloze',
    context: '',
    prompt: '« Nous cherchons une solution ______ soit acceptable pour toutes les parties. »',
    options: ['qui', 'que', 'dont', 'où'],
    answer: 0,
    explain:
      'The relative pronoun is the subject of "soit" ("une solution qui soit"), so "qui" is required, not the direct-object "que".',
  },
  {
    id: 'st_ec_b2',
    strand: 'ecrit',
    level: 'B',
    kind: 'erreur',
    context: 'Les données qu’on a obtenus montrent une baisse nette des demandes.',
    prompt: 'Vérifiez les segments proposés.',
    options: ['« Les données »', '« qu’on a obtenus »', '« montrent une baisse »', 'Aucun des choix offerts'],
    answer: 1,
    explain:
      'Agreement error in segment B: "que" (direct object of "obtenir") refers to "les données" (feminine plural) before the verb, so the participle must be "obtenues". Segment C ("montrent") correctly agrees with "les données".',
  },
  {
    id: 'st_ec_c1',
    strand: 'ecrit',
    level: 'C',
    kind: 'cloze',
    context: '',
    prompt: '« Bien que le rapport ______ long, son résumé tient en une page. »',
    options: ['soit', 'est', 'serait', 'fût'],
    answer: 0,
    explain:
      '"Bien que" governs the subjunctive; with a main clause in the present ("tient"), standard sequence of tenses requires present subjunctive "soit", not "est" (indicative), "serait" (conditional) or "fût" (imperfect subjunctive).',
  },
  {
    id: 'st_ec_c2',
    strand: 'ecrit',
    level: 'C',
    kind: 'erreur',
    context: 'Malgré les réserves exprimées, la proposition a été largement approuvée par le comité.',
    prompt: 'Vérifiez les segments proposés.',
    options: [
      '« Malgré les réserves exprimées, »',
      '« la proposition a été »',
      '« largement approuvée »',
      'Aucun des choix offerts',
    ],
    answer: 3,
    explain:
      'No error anywhere: "exprimées" agrees with "les réserves" (feminine plural), passive "a été approuvée" agrees with "la proposition" (feminine singular), and the adverb placement is standard. Do not invent errors when syntax is clean.',
  },
  {
    id: 'st_ec_c3',
    strand: 'ecrit',
    level: 'C',
    kind: 'erreur',
    context: 'Le dossier sur lequel nous travaillons depuis un mois est prêt pour être présenter demain.',
    prompt: 'Vérifiez les segments proposés.',
    options: [
      '« Le dossier sur lequel nous travaillons »',
      '« depuis un mois est prêt »',
      '« pour être présenter demain »',
      'Aucun des choix offerts',
    ],
    answer: 2,
    explain:
      'Infinitive/participle confusion (-er vs -é) in segment C: after "pour être" in a passive construction, use the past participle "présenté", not the infinitive "présenter".',
  },

  // ---- Oral (progressive A -> B -> C interview prompts, spoken privately without mic) ----
  {
    id: 'st_or_a1',
    strand: 'oral',
    level: 'A',
    kind: 'oral',
    options: null,
    context: 'Routine warm-up situation (spoken aloud privately, without microphone).',
    prompt: 'Décrivez votre horaire de travail habituel et dites avec qui vous collaborez le plus souvent.',
    model:
      'Je commence habituellement vers huit heures trente. La matinée sert à traiter les demandes urgentes, puis je réponds aux courriels. Je travaille surtout avec deux collègues du même bureau, et nous faisons un point ensemble à la fin de la journée.',
    explain:
      'Self-check criteria (level A): short understandable statements, everyday routine vocabulary, simple present-tense verbs, clear time markers.',
  },
  {
    id: 'st_or_b1',
    strand: 'oral',
    level: 'B',
    kind: 'oral',
    options: null,
    context: 'Complication concrète au comptoir de service (spoken aloud, no microphone).',
    prompt:
      'Une collègue est absente et la file d’attente des usagers s’allonge. Expliquez comment vous gérez la situation, comparez deux façons de faire et dites ce que vous choisissez.',
    model:
      'Je préviens d’abord les usagers du délai approximatif et je regroupe les demandes simples en un guichet rapide. On pourrait aussi rouvrir un second comptoir si une autre employée est disponible, mais cela retarderait ses dossiers en cours. Je privilégie donc le guichet rapide pendant une heure, puis je réévalue le délai avec la responsable.',
    explain:
      'Self-check criteria (level B): connected sequence on a concrete non-routine topic, comparison of alternatives under complication, conditional forms used to weigh options.',
  },
  {
    id: 'st_or_b2',
    strand: 'oral',
    level: 'B',
    kind: 'oral',
    options: null,
    context: 'Amélioration d’un processus interne (spoken aloud, no microphone).',
    prompt:
      'Décrivez une modification simple que l’on pourrait apporter à une procédure de votre service et expliquez ce qu’elle améliorerait et quelle difficulté elle pourrait créer.',
    model:
      'On pourrait utiliser un formulaire unique au lieu de trois formulaires différents. Cela réduirait les erreurs de saisie et ferait gagner du temps aux usagers. En revanche, il faudrait former le personnel à cette nouvelle version, car certains risquent de chercher les anciennes cases au début.',
    explain:
      'Self-check criteria (level B): comprehensible main points, cause-and-effect linking, conditional / future forms with occasional self-repair that does not block communication.',
  },
  {
    id: 'st_or_c1',
    strand: 'oral',
    level: 'C',
    kind: 'oral',
    options: null,
    context: 'Résumé d’une réunion divergente (SLE C descriptor: summarize a discussion).',
    prompt:
      'Résumez à voix haute cette réunion : une direction veut prolonger les heures d’ouverture au public, une autre souligne le manque d’agents aux heures de pointe, et une troisième propose du télétravail partiel pour absorber les tâches administratives. Concluez par l’accord trouvé (prolongation limitée aux mardis et jeudis).',
    model:
      'Pour résumer, nous partagions le souci d’améliorer l’accès des usagers, mais nous divergions sur les moyens : ouvrir davantage sans ajouter de personnel aurait accru la pression aux heures de pointe, tandis que le télétravail seul ne répond pas directement au besoin d’accueil. L’accord retenu consiste à prolonger les heures seulement deux soirs par semaine, mardi et jeudi, en libérant du temps administratif grâce au télétravail les autres jours.',
    explain:
      'Self-check criteria (level C): clear, detailed summary separating positions and compromise, precise concession connectors, complex syntax with controlled accuracy.',
  },
  {
    id: 'st_or_c2',
    strand: 'oral',
    level: 'C',
    kind: 'oral',
    options: null,
    context:
      'Opinion et hypothèse sur l’organisation du travail (SLE C descriptors: sustain opinions; hypothetical questions).',
    prompt:
      'Êtes-vous favorable à une semaine de travail comprimée en quatre jours pour les services publics ? Puis réagissez à cette hypothèse : si une partie des usagers s’y opposait parce que les bureaux seraient fermés le vendredi, comment répondriez-vous à leurs critiques ?',
    model:
      'Je serais favorable à l’idée uniquement si la continuité du service était garantie sur cinq jours. La semaine comprimée peut améliorer le bien-être des agents sans réduire leurs heures totales, mais une fermeture du vendredi pénaliserait les personnes qui travaillent ailleurs en semaine. Face à ces critiques, je proposerais un roulement des équipes pour maintenir une présence physique le vendredi tout en offrant l’avantage à une partie du personnel.',
    explain:
      'Self-check criteria (level C): qualified opinion sustained with arguments, hypothetical response with si + imperfect / conditional, abstract vocabulary and natural flow.',
  },
  {
    id: 'st_or_c3',
    strand: 'oral',
    level: 'C',
    kind: 'oral',
    options: null,
    context: 'Arbitrage budgétaire et bilinguisme de service (SLE C: complex and hypothetical questions).',
    prompt:
      'Si votre ministère devait réduire son budget de dix pour cent tout en maintenant l’accès aux services essentiels et les obligations linguistiques, quelles priorités proposeriez-vous et quelles découpes refuseriez-vous ?',
    model:
      'Je chercherais d’abord les économies sur les déplacements, les espaces peu utilisés et les contrats non essentiels. En revanche, je refuserais de réduire les effectifs affectés à l’accueil bilingue ou aux services urgents, car ce sont des obligations légales autant que des engagements envers la population. J’accompagnerais les compressions d’une révision trimestrielle pour corriger celles qui dégraderaient le service sans l’améliorer.',
    explain:
      'Self-check criteria (level C): structured prioritization with explicit non-negotiable limits, nuanced subordination and conditional forms, errors rare and non-obscuring.',
  },
];

export const SLE_TRACK_ITEMS = Object.freeze(
  RAW_ITEMS.map((x) =>
    Object.freeze({ ...x, credit: CREDIT, ...(x.options ? { options: Object.freeze(x.options.slice()) } : {}) }),
  ),
);

export const SLE_TRACK_STRANDS = Object.freeze(
  SLE_EN_STRINGS.strandLabels.map((s) => Object.freeze({ id: s.id, label: s.label })),
);

const STRAND_IDS = /** @type {Set<string>} */ (new Set(SLE_TRACK_STRANDS.map((s) => s.id)));
const LEVEL_RANK = { A: 0, B: 1, C: 2 };
const LEVELS = new Set(['all', 'A', 'B', 'C']);

export function sleTrackDeck(strand = 'parcours', level = 'all') {
  const pool = STRAND_IDS.has(strand) ? strand : 'parcours';
  const lvl = LEVELS.has(level) ? level : 'all';
  return SLE_TRACK_ITEMS.filter((x) => (pool === 'parcours' || x.strand === pool) && (lvl === 'all' || x.level === lvl))
    .slice()
    .sort(
      (a, b) =>
        LEVEL_RANK[a.level] - LEVEL_RANK[b.level] ||
        (a.strand < b.strand ? -1 : a.strand > b.strand ? 1 : 0) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
}

export function sleTrackKindLabel(item) {
  if (item.strand === 'oral') return SLE_EN_STRINGS.kindLabels.oral;
  if (item.kind === 'erreur') return SLE_EN_STRINGS.kindLabels.erreur;
  if (item.strand === 'lecture') {
    return item.kind === 'cloze' ? SLE_EN_STRINGS.kindLabels.lectureCloze : SLE_EN_STRINGS.kindLabels.lectureQuestion;
  }
  return SLE_EN_STRINGS.kindLabels.ecritCloze;
}

export function sleInstructionFor(item) {
  if (!item || typeof item !== 'object') return '';
  if (item.strand === 'oral') return SLE_EN_STRINGS.instructions.oral;
  if (item.kind === 'erreur') return SLE_EN_STRINGS.instructions.erreur(SLE_FR_STRINGS.aucunDesChoixOfferts);
  return item.kind === 'cloze' ? SLE_EN_STRINGS.instructions.cloze : SLE_EN_STRINGS.instructions.question;
}

function sleTrackCompetency(item) {
  if (item.strand === 'oral') return 'SLE Oral practice (non-official): progressive spoken expression and self-check';
  if (item.kind === 'erreur') return 'SLE Written practice (non-official): error identification / no-error control';
  if (item.kind === 'cloze')
    return (
      'SLE fill-in-the-blank practice (non-official): ' +
      (item.strand === 'lecture' ? 'reading' : 'written') +
      ' form choice'
    );
  return 'SLE text-question practice (non-official): reading comprehension';
}

export const SLE_TRACK_PROVENANCE = Object.freeze({
  author: 'OmniScope cleanroom original',
  licenceSpdx: 'MIT',
  reviewStatus: 'author-reviewed (independent linguistic review NOT_RUN)',
});

export const SLE_TRACK_ITEM_REGISTER = Object.freeze(
  SLE_TRACK_ITEMS.map((item) =>
    Object.freeze({
      id: item.id,
      strand: item.strand,
      level: item.level,
      kind: item.kind,
      competency: sleTrackCompetency(item),
      author: SLE_TRACK_PROVENANCE.author,
      licenceSpdx: SLE_TRACK_PROVENANCE.licenceSpdx,
      reviewStatus: SLE_TRACK_PROVENANCE.reviewStatus,
    }),
  ),
);

export function sleTrackEvaluate(item, picked) {
  if (!item || typeof item !== 'object') return { correct: null, model: '', explain: '' };
  if (item.strand === 'oral') {
    return {
      correct: null,
      model: item.model,
      explain: item.explain || '',
    };
  }
  return {
    correct: Number.isInteger(picked) && picked === item.answer,
    model: item.options[item.answer],
    explain: item.explain,
  };
}

export function createSleSession() {
  return {
    strand: 'parcours',
    level: 'all',
    pos: 0,
    revealed: false,
    choice: null,
    ended: false,
    ratings: {},
  };
}

/**
 * Pure session reducer. Draft text is NEVER accepted in state (R06: never store
 * a draft response); draft lives only in the DOM input and is cleared by the UI
 * handler on item-changing actions. Skip is neutral (no rating, no penalty).
 */
function applySleSession(state, action) {
  const base = state && typeof state === 'object' ? state : createSleSession();
  const next = { ...base, ratings: { ...base.ratings } };
  if (!action || typeof action.type !== 'string') return next;

  const currentDeck = () => sleTrackDeck(base.strand, base.level);

  switch (action.type) {
    case 'strand': {
      next.strand = STRAND_IDS.has(action.strand) ? action.strand : 'parcours';
      next.pos = 0;
      next.revealed = false;
      next.choice = null;
      next.ended = false;
      return next;
    }
    case 'level': {
      next.level = LEVELS.has(action.level) ? action.level : 'all';
      next.pos = 0;
      next.revealed = false;
      next.choice = null;
      next.ended = false;
      return next;
    }
    case 'choose': {
      if (base.ended || base.revealed) return next;
      const deck = currentDeck();
      const item = deck[base.pos] ?? deck[0];
      if (!item || !Array.isArray(item.options)) return next;
      if (!Number.isInteger(action.index) || action.index < 0 || action.index >= item.options.length) return next;
      next.choice = action.index;
      return next;
    }
    case 'reveal': {
      if (base.ended || currentDeck().length === 0) return next;
      next.revealed = true;
      return next;
    }
    case 'skip': {
      if (base.ended || currentDeck().length === 0) return next;
      const deck = currentDeck();
      next.pos = deck.length > 0 ? (base.pos + 1) % deck.length : 0;
      next.revealed = false;
      next.choice = null;
      next.ended = false;
      return next;
    }
    case 'rate': {
      const deck = currentDeck();
      if (base.ended || deck.length === 0) return next;
      const rating = action.rating === 'ready' ? 'ready' : action.rating === 'repeat' ? 'repeat' : null;
      if (!rating) return next;
      const item = deck[base.pos] ?? deck[0];
      next.ratings[item.id] = rating;
      next.pos = (base.pos + 1) % deck.length;
      next.revealed = false;
      next.choice = null;
      return next;
    }
    case 'done': {
      next.ended = true;
      next.revealed = false;
      next.choice = null;
      return next;
    }
    case 'resume': {
      next.ended = false;
      return next;
    }
    default:
      return next;
  }
}

/**
 * Clamped public entry: every returned session has an integer pos within the
 * active deck bounds (defensive against synthetic out-of-range state).
 */
export function reduceSleSession(state, action) {
  const out = applySleSession(state, action);
  const deck = sleTrackDeck(out.strand, out.level);
  const pos = Number.isInteger(out.pos) ? out.pos : 0;
  out.pos = deck.length > 0 ? Math.max(0, Math.min(pos, deck.length - 1)) : 0;
  return out;
}
