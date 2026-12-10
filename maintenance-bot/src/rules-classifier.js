// Offline classifier: keyword/regex rules in Hebrew. No network, no AI service.
// Returns the same decision shape as the Claude classifier.
import { IGNORE } from './classifier.js';
import { formatOpenList } from './agent.js';
import { detectEquipment } from './equipment.js';
import { categorize, MES_RE } from './categories.js';

const has = (re, s) => re.test(s);

// Words are matched as substrings, so stems cover inflections (עצר/עצרה/עוצרת).
const CLOSE = /(תוקן|תוקנה|תיקנתי|תיקנו|סגור|נסגר|לסגור|סיימתי|סיימנו|בוצע|טופל|טופלה|הסתדר|חזר[הו]? לעבוד|עובד(ת)? (שוב|תקין|כרגיל)|עובד(ת)?$|תקין|✅)/;
const WAITING = /(ממתינ|ממתין|מחכה|מחכים|הוזמן|הזמנתי|הזמנו|להזמין|חלק חילוף|ספק|חסר חלק|אין חלק)/;
const PROGRESS = /(מטפל|בטיפול|בדרך|אני על זה|לוקח את|לקחתי|מתחיל|התחלתי|הגעתי|אגיע|עובד על זה|בודק)/;
const FIRST_PERSON = /(^|\s)(אני|אנחנו|לקחתי|הגעתי|אגיע|התחלתי|הזמנתי|תיקנתי|סיימתי|בודק|מטפל)(\s|$)/;
const FAULT = /(נזל|לא\s+סופר|לא\s+סופרת|לא\s+מעדכן|לא\s+מתעדכן|לא\s+מראה|לא\s+רושם|לא\s+(?:נכנס|נכנסת|נסגר|נסגרת|נפתח|נפתחת|נדלק|נדלקת|נעצר|נעצרת|מגיע|מגיעה|זז|זזה|מסתובב|מגיב|מגיבה|מתחיל|מתחילה|מזריק|מזריקה|ממלא|ממלאה|יונק|מזין|מייבש|מתייבש|סוגר|סוגרת|פותח|פותחת|תופס|תופסת|שולף|מוציא|מוציאה|מדליק|מפעיל|פועל|פועלת|נטען|מתחבר|מתאפס|מחזיק|מחזיקה)|לא\s+[נמ][א-ת]{3,}|תקלה|חור|חורים|סדק|קרוע|פרוץ|שרוף|שרופ|מקולקל|לא תקין|לא דולק|כבה|כבוי|חסום|סתום|לא יורד|לא עולה|תקול|לא עובד|לא עובדת|לא נדלק|לא נדלקת|נתקע|תקוע|דולף|דולפת|דליפ|נוזל|שבור|נשבר|נשברה|עצר|עוצר|עומדת|עומד|רעש|חם מדי|מתחמם|לא מקרר|לא מחמם|קצר|שריפ|עשן|ריח שרוף|אזעקה|התראה|alarm|error|שגיאה|לא תופס|לא סוגר|לא פותח|בעיה|לתקן|צריך טכנאי|צריך חשמלאי|קפץ|נפל|נפלה|נופל|מפיל|נופלות|סדוק|זורק|לא מוציא|לא שולף|לא מוריד|לא משחרר|משתחרר|רופף|מטפטף|טפטוף|נזיל|רנר|ראנר|ספרו|runner|sprue|גריפר|תפסנית|ואקום|וקום|הוט ראנר|hot runner|פלאש|flash|שורט|short|חסר מילוי|בועות|שקיעות|עיוות|נקודות שחורות|חוטים|פין שבור|פינים|נקרע|לחץ נמוך|לחץ גבוה|ברז|פיצוץ)/i;
const URGENT = /(עצר|עוצר|עומדת|עומד|דחוף|מיידי|מייד|שריפ|עשן|קצר|חשמל|דליפ|דולף|בטיחות|סכנה|פציע|נפגע|השבת|ייצור עומד|קו עומד)/;
const LOW = /(לא דחוף|כשיתפנה|כשיהיה זמן|נורה|ניקיון|שלט|קוסמטי)/;
const NEW_HINT = /(עוד תקלה|תקלה נוספת|תקלה חדשה|בעיה נוספת|בנוסף)/;
// Phrases that contain a fault word but mean the opposite ("no problem").
const NOT_FAULT = /(אין בעיה|אין בעיות|בלי בעיה|לא בעיה|אין תקלה|אין תקלות|ללא תקלות)/g;
// "444 ממתינה לרובוט": the machine is idle, waiting for something – a ticket when none is open.
const WAITING_FOR = /(ממתין|ממתינה|ממתינים|ממתינות|מחכה|מחכים|מחכות|עומדת|עומד|עומדים)\s+ל\S+/;
// English: technicians often copy the machine's screen message ("control card 2 defective").
const FAULT_EN = /\b(defect(ive)?|faulty|fault|failure|fail(ed|s)?|broken|break|error|alarm|not working|doesn'?t work|stuck|jammed|leak(ing|age)?|damaged|burn(t|ed)?|short circuit|overheat(ing)?|overload|no signal|no power|missing|replace|repair|malfunction|emergency|tripped|crack(ed)?|noise|vibration|warning)\b/i;
const QUERY = /^(\?|מה (פתוח|המצב|הסטטוס)|יש (משהו )?פתוח|כמה (קריאות )?פתוח|מה עם|מי מטפל|איפה עומד)/;

// Words that mean the problem is in the robot / take-out (runner, sprue, gripper, vacuum).
const ROBOT_HINT = /(רנר|ראנר|ספרו|runner|sprue|גריפר|תפסנית|ואקום|וקום|לא שולף|לא מוציא|מפיל|מוצרים נופלים|נופלים מוצרים)/i;
// A request to do something on a machine ("please check 339", "no air gauge on 667, please fit one").
const REQUEST = /(סטאפ|סט\"פ|סט״פ|סטפ|סט אפ|setup|set up|הסבה|כיוון|כיול|תבדקו|תבדוק|לבדוק|בבקשה ל|צריך ל|להחליף|להתקין|לשים|לתקן|אין שעון|^אין |\. ?אין |חסר |לעשות|לבצע|להכין|לחבר|לנתק|להעביר|להרכיב|לפרק|לסדר|לטפל|לכוון|לכייל|להוסיף|לנקות|דרוש|נדרש|צריך|חסר|חסרה|חסרים)/;

const EQUIPMENT = [
  "צ'ילר", 'צילר', 'צ׳ילר', 'מדחס', 'קומפרסור', 'מייבש', 'רובוט', 'מסוע', 'תבנית', 'מגרסה', 'טוחנת',
  'מנוף', 'מלגזה', 'מזגן', 'גנרטור', 'משאבה', 'לוח חשמל', 'מערבל', 'מטען', 'דוזר', 'ווקום', 'מגדל קירור',
  'תפסנית', 'גריפר', 'הוט ראנר', 'בקר טמפרטורה', 'מחמם תבנית', 'מזין', 'יבשן', 'שסתום', 'שעון אוויר',
];
const BRANDS = ['Engel', 'Arburg', 'KraussMaffei', 'Krauss', 'Haitian', 'Battenfeld', 'Sumitomo', 'Demag', 'Husky', 'Netstal', 'Wittmann', 'Yushin', 'Sepro', 'Negri Bossi', 'Boy', 'Fanuc'];

export function extractMachine(text) {
  for (const b of BRANDS) {
    const m = text.match(new RegExp(`\\b${b}\\s*#?(\\d{1,3})?`, 'i'));
    if (m) return m[1] ? `${b} ${m[1]}` : b;
  }
  const nums = [];
  // "מכונה 7", "ממכונה 460", "מכ' 3"
  for (const m of text.matchAll(/(?:מכונה|מכונת|מכונות|מכ'|מ')\s*(?:מס(?:פר|'|׳)?\s*)?#?\s*(\d{1,4})/g)) nums.push(m[1]);
  // The team usually writes just the machine number, always 3 digits: "339 מפילה", "124 + 555", "ב667"
  if (!nums.length) {
    for (const m of text.matchAll(/(?<![\d#:.\/])(?:^|(?<=[\s(,+\-–בלמוה]))(\d{3})(?![\d:%\/]|\.\d)/g)) nums.push(m[1]);
  }
  const unique = [...new Set(nums)];
  if (unique.length === 1) return `מכונה ${unique[0]}`;
  if (unique.length > 1) return `מכונות ${unique.join(', ')}`;
  for (const e of EQUIPMENT) {
    const i = text.indexOf(e);
    if (i >= 0) {
      const num = text.slice(i + e.length).match(/^\s*#?(\d{1,3})/);
      return num ? `${e} ${num[1]}` : e;
    }
  }
  return '';
}

const norm = (s) => s.replace(/[׳']/g, "'").replace(/\s+/g, ' ').trim();
const sameMachine = (a, b) => a && b && norm(a).replace(/צילר/, "צ'ילר") === norm(b).replace(/צילר/, "צ'ילר");

function makeTitle(text) {
  const clean = text.replace(/#\d+/g, '').replace(/\s+/g, ' ').trim();
  return clean.length > 70 ? clean.slice(0, 67) + '…' : clean;
}

export function createRulesClassifier() {
  return async function classify({ text, sender, replyToTicket, openTickets }) {
    const hasMedia = /\[מצורפת [^\]]+\]/.test(text);
    const t = text.replace(/\[מצורפת [^\]]+\]/, '').trim();
    const tf = t.replace(NOT_FAULT, ' ');
    const machine = extractMachine(t);
    const assignee = FIRST_PERSON.test(t) ? sender : '';
    const base = { ...IGNORE, machine, assignee };

    // Questions about the ticket list.
    if (QUERY.test(t)) {
      const list = machine ? openTickets.filter((x) => sameMachine(x.machine, machine)) : openTickets;
      return { ...base, action: 'query', reply: machine && !list.length ? `אין קריאות פתוחות על ${machine}.` : formatOpenList(list) };
    }

    // Which existing ticket is this about?
    let ticketId = replyToTicket || 0;
    // "ממנן 21 תוקן", "תנור 705 בטיפול": match the open ticket of that exact equipment.
    if (!ticketId && !NEW_HINT.test(t)) {
      const eq = detectEquipment(t, machine);
      if (eq.type && eq.type !== 'injection' && eq.number) {
        const match = openTickets.filter((x) => x.eq_type === eq.type && x.eq_number === eq.number);
        if (match.length === 1) ticketId = match[0].id;
      }
    }
    const eqMsg = detectEquipment(t, machine);
    const sameEquipment = (x) => (eqMsg.type === 'injection' ? ['injection', ''].includes(x.eq_type || '') : x.eq_type === eqMsg.type);
    const updateIntent = has(CLOSE, t) || has(WAITING, t) || has(PROGRESS, t);
    if (!ticketId && machine && !NEW_HINT.test(t)) {
      const nums = machine.match(/\d+/g) || [];
      let match = openTickets.filter(
        (x) => sameMachine(x.machine, machine) || (nums.length && nums.some((n) => (x.machine.match(/\d+/g) || []).includes(n)))
      );
      // Several open tickets on the machine: the one on the same equipment (robot / oven / the machine itself).
      if (match.length > 1 && eqMsg.type) {
        const same = match.filter(sameEquipment);
        if (same.length) match = same;
      }
      if (match.length === 1) ticketId = match[0].id;
      else if (match.length > 1 && updateIntent && !has(FAULT, tf)) {
        return {
          ...base,
          action: 'query',
          reply: `יש ${match.length} קריאות פתוחות על ${machine} – לאיזו הכוונה? כתבו את מספר הקריאה, למשל \`#${match[0].id} תוקן\`\n` +
            match.map((x) => `#${x.id} ${x.title}`).join('\n'),
        };
      }
    }

    if (ticketId) {
      // A reply that clearly reports a different machine's fault is a new ticket.
      const target = openTickets.find((x) => x.id === ticketId);
      const otherMachine = machine && target?.machine && !sameMachine(machine, target.machine);
      // A new fault on other equipment of the same machine ("חור בתנור ב453" while the robot of 453 is open)
      // is a new ticket too – unless it is a Reply, or the open ticket is a generic "machine fault".
      const otherEquipment =
        !replyToTicket && eqMsg.type && target?.eq_type && eqMsg.type !== target.eq_type && target.category !== 'machine_general';
      // A different kind of fault on the same machine ("460 נזלת שמן" open, then "460 יש פלאש") is a new
      // ticket too – unless it is a Reply, or one of the two has no clear kind.
      const msgCat = categorize(tf);
      const vague = ['other', 'machine_general', '', undefined];
      const otherCategory = !replyToTicket && !vague.includes(msgCat) && !vague.includes(target?.category) && msgCat !== target.category;
      if (!((otherMachine || otherEquipment || otherCategory) && (has(FAULT, tf) || has(FAULT_EN, tf) || has(MES_RE, tf)))) {
        const note = makeTitle(t);
        // "לא נסגרת תבנית" / "עדיין לא תוקן" are not closings.
        const negated = /לא\s+(\S+\s+)?(תוקן|תוקנה|עובד|עובדת|תקין|תקינה|נסגר|נסגרת|סגור|סגורה|טופל|טופלה|הסתדר|בוצע)/;
        if (has(CLOSE, t) && !has(negated, t) && !has(/עדיין|יטופל|יתוקן|לטפל|לתקן/, t)) return { ...base, action: 'close', ticket_id: ticketId, note };
        if (has(WAITING, t)) return { ...base, action: 'status_change', ticket_id: ticketId, new_status: 'waiting_parts', note };
        if (has(PROGRESS, t)) return { ...base, action: 'status_change', ticket_id: ticketId, new_status: 'in_progress', assignee: assignee || '', note };
        return { ...base, action: 'update', ticket_id: ticketId, note };
      }
    }

    // A fault word, or a photo with a machine name (people often just send a picture + "machine 7 ...").
    const photoReport = hasMedia && machine && !has(CLOSE, t) && !QUERY.test(t);
    const machineRequest = machine && (has(REQUEST, t) || has(WAITING_FOR, t) || has(MES_RE, t));
    if (((has(FAULT, tf) || has(FAULT_EN, tf)) && t.length >= 6) || photoReport || machineRequest) {
      const priority = has(/לא דחוף|כשיתפנה|כשיהיה זמן/, t) ? 'low' : has(URGENT, t) ? 'urgent' : has(LOW, t) ? 'low' : 'normal';
      let title = makeTitle(t);
      if (ROBOT_HINT.test(t) && !/רובוט/.test(t)) title = `רובוט – ${title}`;
      return { ...base, action: 'new_ticket', title, priority, assignee: '' };
    }

    return { ...IGNORE };
  };
}
