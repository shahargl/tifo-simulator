import { blockSheets, colorName, DEFAULT_CUES, type Painting } from './paint-model';

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text: string) {
  const el = document.createElement(tag); el.textContent = text; return el;
}

/** Render from the live assignment model, not the current viewport. Ticket
 * labels and coach-entered cues are text, never HTML. */
export function renderSheet(host: HTMLElement, model: Painting, lang: 'he' | 'en'='en') {
  const he=lang==='he';
  host.lang=lang; host.dir=he?'rtl':'ltr';
  const materialName=(kind:'card'|'flag',color:string,count:number)=>{
    const en=colorName(color);
    if(!he)return `${en.toLowerCase()} ${kind}${count===1?'':'s'}`;
    const adj:Record<string,[string,string]>={Red:['אדום','אדומים'],White:['לבן','לבנים'],Black:['שחור','שחורים'],Gold:['זהוב','זהובים']};
    return `${kind==='flag'?(count===1?'דגל':'דגלים'):(count===1?'כרטיס':'כרטיסים')} ${adj[en]?.[count===1?0:1]??color}`;
  };
  host.replaceChildren();
  const sheets = blockSheets(model);
  if (!sheets.length) {
    host.append(node('p', he?'עדיין אין שיבוצים. בחרו מושב במפה כדי ליצור דף לגוש.':'No materials assigned yet. Paint a ticket to create its block sheet.'));
    return;
  }
  for (const { block, materials, rows } of sheets) {
    const page = document.createElement('article');
    page.className = 'paint-block-sheet'; page.dataset.sheetBlock = block.name;
    page.append(node('small', he?'בלומפילד  /  תפאורה מקורית  /  יום משחק':'BLOOMFIELD  /  ORIGINAL DISPLAY  /  MATCH DAY'),
      node('h3', he?`גוש ${block.name} · שער ${block.gate}`:`Block ${block.name} · Gate ${block.gate}`));
    const n = materials.reduce((sum, m) => sum + m.count, 0);
    page.append(node('p', he?`${n} מתוך ${block.tickets.length} מושבים משתתפים. אין לחלק ציוד למושבים שאינם ברשימה.`:`${n} of ${block.tickets.length} seats participate. No materials for unlisted seats.`),
      node('h4', he?'ציוד לחלוקה':'Materials to distribute'));
    const list = document.createElement('ul');
    for (const m of materials) list.append(node('li', `${m.count} × ${materialName(m.kind,m.color,m.count)}`));
    page.append(list, node('h4', he?'סימנים לביצוע':'Cues'));
    for (const kind of ['flag', 'card'] as const) {
      if (materials.some(m => m.kind === kind)) {
        const label=kind==='flag'?(he?'דגלים':'Flags'):(he?'כרטיסים':'Cards');
        const cue=he && model.cues[kind]===DEFAULT_CUES[kind] ? (kind==='flag'
          ? 'לנופף בסימן של הקאפו ולהוריד בסימן השני.' : 'להרים לכיוון הדשא בסימן של הקאפו ולהוריד בסימן השני.') : model.cues[kind];
        page.append(node('p',`${label}: ${cue}`));
      }
    }
    page.append(node('h4', he?'שיבוץ לפי מושב':'Ticket assignments'));
    const table = document.createElement('table');
    table.setAttribute('aria-label', he?`שיבוץ מושבים בגוש ${block.name}`:`Ticket assignments for block ${block.name}`);
    const header = table.createTHead().insertRow();
    for (const text of he?['שורה','מושבים','ציוד']:['Row', 'Ticket seats', 'Hand out']) {
      const th = node('th', text); th.scope = 'col'; header.append(th);
    }
    const body = table.createTBody();
    for (const { row, seats, material } of rows) {
      const tr = body.insertRow();
      const positions=he?seats.replace(/\(position (\d+) from left\)/g,'(מקום $1 משמאל)'):seats;
      for (const text of [row, positions, materialName(material.kind,material.color,1)]) tr.insertCell().textContent = text;
    }
    page.append(table);
    if (rows.some(r => r.seats.includes('from left'))) {
      page.append(node('p', he?'במספרי מושבים כפולים מצוין גם המיקום משמאל, במבט מכיוון הדשא.':'Repeated ticket numbers are marked by their position from the left on the unfolded row, as viewed from the pitch.'));
    }
    host.append(page);
  }
}
