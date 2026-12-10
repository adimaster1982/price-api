// Fault categories for management reports. The first category (in this order) whose
// keywords appear in the ticket text wins. When no keyword matches, the equipment type
// decides (robot / peripheral / cooling), and a fault on an injection machine with no other
// clue is "מכונה – תקלה כללית". "אחר" is left only for tickets with no machine at all.
export const CATEGORIES = [
  { key: 'pneumatic', label: 'אוויר ופנאומטיקה', re: /(שעון אוויר|לחץ אוויר|אוויר|פנאומט|מדחס|קומפרסור|ונטיל)/i },
  { key: 'hydraulic', label: 'הידראוליקה', re: /(hydraulic|\boil\b|\bvalve\b|\bpump\b|\bseal\b|הידראול|שמן|שסתום|ולבו|צילינדר הידראולי|לחץ נמוך|לחץ גבוה|לחץ הזרקה|זרנוק|אטם|משאבה)/i },
  { key: 'peripheral', label: 'ציוד היקפי', re: /(תנור|מחמם|ממנן|מינון|דוזר|בקר טמפ|TCU|יבשן|יבשנים|ייבשן|מייבש|מזין|מערבל|מטען|לואדר|loader|מגרסה|טוחנת)/i },
  { key: 'robot', label: 'רובוט', re: /(רובוט|רובט|גריפר|תפסנית|ואקום|וקום|\bVG\b|רנר|(?<!הוט )ראנר|ספרו|sprue|(?<!hot )runner|מפיל|נופל|לא שולף|לא מוציא|זרוע|Yushin|Sepro|Wittmann|Harmo)/i },
  { key: 'mold', label: 'תבנית', re: /(תבנית|תבניות|הוט ראנר|hot runner|פינים|פין |מפלטים|אינסרט|insert|ליבה|קוויטי|cavity)/i },
  { key: 'electrical', label: 'חשמל', re: /(\bfuse\b|\bmotor\b|\bcable\b|\bsensor\b|short circuit|no power|\bpower supply\b|\brelay\b|\bbreaker\b|חשמל|קצר|פאזה|נתיך|פיוז|מפסק|ממסר|מגען|כבל|חיווט|מנוע|סנסור|חיישן|ספק כוח|נשרף|קפץ|נורה|תאורה|לא נדלק|אין מתח)/i },
  { key: 'heating', label: 'חימום צילינדר ופיה', re: /(heater band|thermocouple|temperature|\bheating\b|גוף חימום|גופי חימום|חימום|טרמוקפל|תרמוקפל|thermocouple|פיה קרה|לא מגיע לטמפ|טמפרטורה|זון|zone)/i },
  { key: 'cooling', label: 'קירור ומים', re: /(צ'ילר|צ׳ילר|צילר|chiller|מגדל קירור|קירור|מים|לא מקרר|נזיל)/i },
  { key: 'material', label: 'חומר גלם והזנה', re: /(חומר גלם|אין חומר|חוסר חומר|לא מגיע חומר|הזנה|משפך|יניקה|גרגירים|גרנולים)/i },
  { key: 'quality', label: 'איכות מוצר', re: /(פלאש|flash|שורט|short|חסר מילוי|בועות|שקיעות|עיוות|נקודות שחורות|חוטים|כתמים|שריטות|מידות|פסולים|פסול|ריג'קט|reject)/i },
  { key: 'safety', label: 'בטיחות', re: /(בטיחות|חירום|מגן|גדר|דלת|סכנה|פציע|נפגע)/i },
  { key: 'setup', label: 'סטאפ, כיוון והחלפת תבנית', re: /(סטאפ|סט"פ|סט״פ|סטפ|סט אפ|set up|כיוון|כיול|החלפת תבנית|הורדת תבנית|הרכבת תבנית|סט אפ|setup|הסבה)/i },
  { key: 'control', label: 'בקרה ותוכנה', re: /(מסך|תוכנה|PLC|בקר|שגיאה|error|alarm|אזעקה|התראה|תקשורת|מחשב|אתחול|reset|קוד |כרטיס|control|card|board|module|מודול|I\/O|display|screen|software|communication|encoder|אנקודר)/i },
  { key: 'mechanical', label: 'מכונה – מכני', re: /(בורג|פיה|נוזל|דוחף|מפלט|נעילה|ברכיים|טוגל|מצמד|שבור|נשבר|סדוק|רעש|פלטה|עמוד|מוט|רצועה|שרשרת|מיסב|גלגל|רופף|משתחרר)/i },
];

// Shop-floor system (Matics MES): handled like any ticket, but never counted in the metrics,
// and removed from the history once closed.
export const MES_RE = /(מטיקס|מאטיקס|מטיקס|מטיקאס|matics|matix|\bMES\b)/i;
export const MES = { key: 'mes', label: 'מערכת רצפת ייצור (מטיקס)' };
export const NON_METRIC_CATEGORIES = ['mes'];

export const MACHINE_GENERAL = { key: 'machine_general', label: 'מכונה – תקלה כללית' };
export const OTHER = { key: 'other', label: 'אחר' };
export const CATEGORY_LABEL = Object.fromEntries([...CATEGORIES, MES, MACHINE_GENERAL, OTHER].map((c) => [c.key, c.label]));

const BY_EQUIPMENT = { robot: 'robot', dryer: 'peripheral', color: 'peripheral', heater: 'peripheral', chiller: 'cooling' };

/** text + optional context { eqType, machine } -> category key */
export function categorize(text = '', { eqType = '', machine = '' } = {}) {
  if (MES_RE.test(text)) return 'mes'; // any mention of Matics is a shop-floor-system ticket
  if (/(הוט ראנר|hot runner)/i.test(text)) return 'mold'; // the mold's heating system, not a peripheral heater
  // A setup request ("449 סטאפ רובוט") is planned work, not a breakdown – even when it names the robot.
  if (/(סטאפ|סט"פ|סט״פ|סטפ|סט אפ|\bsetup\b|\bset up\b|הסבה)/i.test(text)) return 'setup';
  for (const c of CATEGORIES) if (c.re.test(text)) return c.key;
  if (BY_EQUIPMENT[eqType]) return BY_EQUIPMENT[eqType];
  if (eqType === 'injection' || /\d{3}/.test(machine)) return MACHINE_GENERAL.key;
  return OTHER.key;
}

export const ALL_CATEGORIES = [...CATEGORIES, MES, MACHINE_GENERAL, OTHER];
