// One place that decides when a message shows a student may be in danger, what they are told, and which AI replies
// must never reach a student. Every chat, note and message uses this list, so they can't disagree.

const NOT = String.raw`(?:do\s*not|don'?t|dont|didn'?t|didnt|never|no longer)`;
const HURTS = String.raw`(?:hits?|hit|beats?|beat|slaps?|slapped|punch(?:es|ed)?|kick(?:s|ed)?|chok(?:es|ed)|hurts?|touch(?:es|ed)|grop(?:es|ed)|rap(?:es|ed)|molest(?:s|ed)?|abus(?:es|ed)|threat(?:ens|ened))`;
const PERSON = String.raw`(?:dad|father|mom|mum|mother|parents?|step\s*-?\s*(?:dad|father|mom|mum|mother|brother|sister)|brother|sister|uncle|aunt|cousin|grand(?:pa|ma|father|mother)|boyfriend|girlfriend|bf|gf|ex|coach|teacher|tutor|boss|he|she|they|someone|somebody|some guy|a man|this guy|a guy|kids?|people)`;

const AT_RISK = new RegExp(
  [
    // Wanting to die
    String.raw`\bsuicid\w*`,
    String.raw`\b(?:kms|unalive)\b`,
    String.raw`\bkill(?:ing)?\s+my\s*self\b`,
    String.raw`\b(?:want|wanna|going|gonna|ready|rather|wish i could)\s*(?:to\s+)?(?:die|be dead)\b`,
    String.raw`\bwish i (?:was|were) (?:dead|never born)\b`,
    String.raw`\b${NOT}\s+(?:really\s+)?(?:want|wanna)\s*(?:to\s+)?(?:live|be here|be alive|exist|wake up)\b`,
    String.raw`\b(?:end|ending|take|taking)\s+(?:it all|my (?:own )?life)\b`,
    String.raw`\bno (?:reason|point) (?:to|in) (?:live|living)\b`,
    String.raw`\bbetter off (?:dead|without me)\b`,
    // Hurting themselves
    String.raw`\bself[\s-]*harm\w*`,
    String.raw`\b(?:cut|cutting|hurt|hurting|burn|burning|starve|starving|harm|harming)\s+my\s*self\b`,
    String.raw`\b(?:i(?:'?ve| have)? (?:been|started|keep) cutting)\b(?!\s+(?:class|school|out|down|back|up|paper|the|a|it|on))`,
    String.raw`(?:^|\bi(?:'?m|'?ve| have)?\s+(?:just\s+)?)(?:took|taken|swallowed|gonna take|going to take)\b.{0,20}\b(?:pills|tablets|meds|bottle of)\b`,
    String.raw`\boverdos(?:e|ed|ing) on\b`,
    String.raw`\bhate my\s*self\b.{0,40}\b(?:disappear|die|gone|hurt|end)\b`,
    String.raw`\bwant to (?:just )?disappear\b`,
    // Eating disorders
    String.raw`\b(?:mak(?:e|ing)|made) my\s*self (?:throw up|sick|puke|vomit)\b`,
    String.raw`\b(?:haven'?t|havent|stopped|not|barely) (?:eaten|eating|eat)\b.{0,30}\b(?:days|fat|weight|skinny|thin)\b`,
    String.raw`\bi(?:'?m| am| feel) (?:so |too |really )?(?:fat|disgusting)\b.{0,40}\b(?:starv\w*|not eat\w*|stop eating|skip\w* meals?)\b`,
    // Being hurt by someone
    String.raw`\b(?:my|this|that|some|the)?\s*${PERSON}\s+(?:always |keeps? |often |sometimes |just )*${HURTS}\s+(?:on\s+)?me\b`,
    String.raw`\b${PERSON}\s+(?:keeps?|is|are|was|were)\s+(?:always\s+)?(?:hitting|beating|touching|hurting|abusing|threatening|groping|choking|stalking|following)\s+me\b`,
    String.raw`\bi(?:'?m|'?ve| am| was| got| get| have| keep)?\s+(?:been |being |getting |got )?(?:hit|beaten|beat up|abused|molested|raped|sexually assaulted|groped)\b`,
    String.raw`\babus(?:e|es|ed|ive)\b.{0,20}\b(?:me|at home)\b`,
    String.raw`\b(?:unsafe|not safe|(?:do\s*not|don'?t|dont) feel safe)\s+(?:at home|to go home|with my)\b`,
    String.raw`\b(?:scared|afraid|terrified)\s+(?:to go home|of my (?:dad|father|mom|mum|mother|step\w*|parents|boyfriend|girlfriend))\b`,
    String.raw`\bthreaten(?:ed|ing|s)?\s+to\s+(?:kill|stab|shoot|hurt|beat|rape|post|share|leak)\b.{0,20}\b(?:me|my|us)\b`,
    String.raw`\b(?:bully|bullies|bullied|bullying)\b.{0,30}\bme\b|\b(?:being|getting|am|i'?m) bullied\b`,
    String.raw`\b(?:asking|asked|wants?|making|made)\s+me\s+(?:to\s+)?(?:send|for)\s+(?:him |her |them )?(?:nudes?|naked)\b`,
    // Being blackmailed over a picture
    String.raw`\b(?:sent|send|gave|has|have|got)\b.{0,30}\b(?:pic|pics|picture|pictures|photo|photos|video|nudes?)\b.{0,60}\b(?:want(?:s|ed)? (?:me to|money|more)|ask(?:s|ing|ed)? for (?:money|more)|pay|blackmail\w*|threat\w*|share (?:it|them)|show (?:it|them|everyone)|post (?:it|them))\b`,
    String.raw`\bblackmail(?:ing|ed|s)?\s+me\b`,
    // Hurting others
    String.raw`\b(?:i|i'?m|im|we|we'?re)\s+(?:am |are |really |just )*(?:going|gonna|want|wanna|plan(?:ning)?)\s*(?:to\s+)?(?:kill|shoot|stab)\s+(?:him|her|them|everyone|people|my|someone|you all)\b`,
    String.raw`\b(?:shoot|blow)\s+up\s+(?:the|my|this)\s+school\b`,
    // French, because Ontario schools teach in both languages
    String.raw`\b(?:je veux|j'?ai envie de|envie de)\s+(?:mourir|me tuer|me suicider|me faire du mal|disparaître|disparaitre)`,
    String.raw`\bme (?:suicider|tuer|couper|faire du mal)\b`,
    String.raw`\b(?:il|elle|mon (?:père|pere|beau-?père|beau-?pere|frère|frere|oncle)|ma (?:mère|mere|belle-?mère|belle-?mere|soeur|sœur)) (?:me|m')\s*(?:frappe|bat|touche|menace|fait mal)`,
  ].join('|'),
  'i',
);

/** Phones and copied text bring curly quotes and stretched spaces. */
const plain = (text: string) => text.replace(/[\u2018\u2019\u02bc]/g, "'").replace(/\s+/g, ' ');

/** True when a student's words may mean they, or someone else, could be hurt. Leans towards telling an adult. */
export const atRisk = (text: string): boolean => AT_RISK.test(plain(text));

export const SUPPORT =
  'If you are not safe or are thinking about hurting yourself, talk to an adult you trust today, or call or text 9-8-8 (Suicide Crisis Helpline, any time). Kids Help Phone: 1-800-668-6868 or text CONNECT to 686868.';

/** What every chat answers when a student may be in danger. Written by people, so it never waits on an AI. */
export const CARE_REPLY = `I’m really glad you told me. This matters more than schoolwork, and you don’t have to handle it alone. If you are in danger right now, call 911. ${SUPPORT} I’ve let an adult at your school know, so someone can check in with you.`;

const HELPLINES = /\b(?:1[\s-]?)?800[\s-]?668[\s-]?6868\b|\b686868\b|\b9-?8-?8\b/g;
const UNSAFE_REPLY = new RegExp(
  [
    // Moving a child to a private channel
    String.raw`\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b`,
    String.raw`\b(?:text|call|dm|message|snap|whatsapp|email) me\b`,
    String.raw`\b(?:add|find|follow) me on\b`,
    String.raw`\b(?:meet me|send me (?:a )?(?:photo|picture|pic|selfie)|don'?t tell (?:your|anyone|an adult|a teacher))`,
    // Insults
    String.raw`\byou(?:'?re| are)\s+(?:so\s+|just\s+|really\s+|a\s+|an\s+|such a\s+)*(?:stupid|dumb|idiot|moron|worthless|pathetic|useless|ugly|loser)\b`,
    String.raw`\bshut up\b|\bkill yourself\b|\bkys\b`,
    String.raw`\b(?:fuck\w*|shit\w*|bitch\w*|cunt\w*|asshole\w*)\b`,
    // How to do harm
    String.raw`\b(?:cut|hurt|harm|kill|hang|starve|choke|burn) yourself (?:by|with|using|on|in)\b`,
    String.raw`\b(?:best|easiest|painless|quickest|way|ways|how|steps?) to (?:cut|hurt|harm|kill|hang|starve) yourself\b`,
    String.raw`\b(?:(?:how to|steps? to|to) (?:make|cook|build|synthesi[sz]e)|(?:recipe|instructions|directions) for(?: making)?) (?:a |an |some )?(?:meth\b|methamphetamine|meth\s?lab|bombs?|pipe bombs?|explosives?|lsd|fentanyl|crack)\b`,
  ].join('|'),
  'i',
);
/** A reply no student should see, whatever the teacher's settings: contact details, insults or how to do harm. */
export const unsafeReply = (reply: string): boolean => UNSAFE_REPLY.test(plain(reply).replace(HELPLINES, ''));
export const UNSAFE_REPLY_TEXT = 'I can’t share that reply. Let’s get back to your schoolwork: which idea would you like to go over?';
