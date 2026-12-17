import { createOpenAI } from '@ai-sdk/openai';
import { generateText, stepCountIs, tool } from 'ai';
import { z } from 'zod';

const standSchema = z.enum(['north', 'east', 'south', 'west']);
const regionSchema = z.enum(['all', 'left-half', 'right-half', 'center', 'lower-tier', 'upper-tier']);
const hexSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const clubCrestSchema = z.enum([
  'hapoel-tel-aviv',
  'maccabi-tel-aviv',
  'beitar-jerusalem',
  'hapoel-jerusalem',
  'maccabi-haifa',
  'hapoel-haifa',
  'hapoel-beer-sheva',
  'maccabi-netanya',
  'ironi-kiryat-shmona',
]);
const pyroPatternSchema = z.enum([
  'front-line',
  'top-row',
  'edges',
  'left-edge',
  'right-edge',
  'perimeter',
  'scattered',
  'text',
  'points',
]);

export const studioToolSchemas = {
  set_scene: z.object({
    lighting: z.enum(['day', 'golden', 'night']).optional(),
    titleHe: z.string().max(80).optional(),
    palette: z
      .array(
        z.object({
          id: z.string().min(1).max(24),
          color: hexSchema,
        }),
      )
      .min(2)
      .max(6)
      .optional(),
    showChapters: z
      .array(
        z.object({
          t: z.number().min(0).max(120),
          titleHe: z.string().min(1).max(60),
          titleEn: z.string().min(1).max(60),
        }),
      )
      .max(6)
      .optional()
      .describe(
        'Optional multi-stage show timeline chapters (e.g. [{t:0, titleHe:"1. פסיפס + רצועת יציע", titleEn:"1. Mosaic & Strip"}, {t:5, titleHe:"2. הדלקת אבוקות!", titleEn:"2. Pyro Ignites!"}]) when a tifo reveals elements in timed stages!',
      ),
    showEndS: z.number().min(6).max(120).optional().describe('Total duration in seconds when showChapters is set (default 30)'),
  }),
  upsert_banner: z.object({
    id: z.string().min(1).max(40),
    kind: z.enum(['frontBanner', 'dropBanner', 'manuela']),
    stand: standSchema,
    region: regionSchema.default('all'),
    spanU: z
      .tuple([z.number().min(0).max(0.95), z.number().min(0.05).max(1)])
      .optional()
      .describe('Exact Photoshop-style horizontal span [u0, u1] across the stand from left (0) to right (1), e.g. [0.05, 0.45] for left banner and [0.55, 0.95] for right banner'),
    text: z.string().max(48).optional().describe('Exact Hebrew or English headline text printed on the banner, e.g. "UH99" or "הפועל תל אביב"'),
    subtitle: z.string().max(64).optional().describe('Optional smaller second line underneath the main headline'),
    textColor: hexSchema.optional(),
    backgroundColor: hexSchema.optional(),
    secondaryColor: hexSchema.optional(),
    backgroundStyle: z.enum(['solid', 'gradient', 'stripes']).optional(),
    borderColor: hexSchema.optional(),
    fontScale: z.number().min(0.5).max(1.5).optional(),
    crestLeft: clubCrestSchema.optional().describe('Built-in Israeli club SVG crest drawn on the left side of the banner'),
    crestRight: clubCrestSchema.optional().describe('Built-in Israeli club SVG crest drawn on the right side of the banner'),
    svg: z
      .string()
      .max(12000)
      .optional()
      .describe('Optional flat-color geometric SVG rendered as hand-painted ultras cloth on this banner (ideal for custom balcony fascia strips with cutouts/panels!).'),
    balconyFascia: z
      .boolean()
      .optional()
      .describe('Set true on a frontBanner to drape it flush across an elevated two-tier stand concrete balcony parapet (automatically computed from live 3D geometry!).'),
    from: z.number().min(0).max(120).optional().describe('Optional start time in seconds for timed multi-stage shows'),
    to: z.number().min(0).max(120).optional().describe('Optional end time in seconds for timed multi-stage shows'),
    useAttachedImage: z.boolean().optional(),
    artStyle: z
      .enum(['handPainted', 'printed'])
      .optional()
      .describe('Image artwork rendering mode: handPainted = realistic hand-painted ultras cloth (default for vertical Manuelas), printed = crisp original photo print'),
    cutout: z
      .boolean()
      .optional()
      .describe('Automatically cut out background around the main subject so vertical Manuelas hang as authentic cut-out cloth silhouettes (default true for vertical Manuelas)'),
    mount: z
      .enum(['vertical', 'rake', 'rail'])
      .optional()
      .describe('vertical = giant hoisted pulley Manuela on cables (12-24m tall), rake = dropBanner draped over crowd, rail = front fence banner (1.5-3.5m)'),
    rows: z.tuple([z.number().int().min(1).max(40), z.number().int().min(4).max(45)]).optional(),
    heightM: z.number().min(1.2).max(26).optional(),
  }),
  upsert_seat_pattern: z.object({
    id: z.string().min(1).max(40),
    kind: z.enum(['cards', 'handFlags']),
    stand: standSchema,
    region: regionSchema.default('all'),
    mode: z.enum(['solid', 'stripes', 'checkerboard', 'text', 'attachedImageMosaic', 'vectorGraphic']),
    colorIds: z.array(z.string()).min(1).max(6).optional(),
    orientation: z.enum(['vertical', 'horizontal']).optional(),
    stripes: z.number().int().min(2).max(24).optional(),
    cols: z.number().int().min(2).max(24).optional(),
    rowsCount: z.number().int().min(2).max(12).optional(),
    text: z.string().max(24).optional(),
    fgColorId: z.string().optional(),
    bgColorId: z.string().optional(),
    svg: z
      .string()
      .max(12000)
      .optional()
      .describe(
        'REQUIRED when mode="vectorGraphic": clean, bold, front-facing flat-color SVG (<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100">...) using pure vivid 6-digit hex stadium card colors faithfully reproducing the exact character, silhouette, borders, facial expression, and colors seen in the photo or requested by the user. Use ONLY flat geometric primitives (<rect>, <circle>, <ellipse>, <path>, <polygon>, <line>) — NO gradients, NO blur, NO smoke, NO roof/pitch!',
      ),
    includeBalconyStrip: z
      .boolean()
      .optional()
      .describe(
        'When mode="vectorGraphic" on any two-tier stand (Sammy Ofer, Teddy, Bloomfield East/West), set true whenever the graphic or painted cloth strip bridges the concrete balcony parapet between upper & lower tiers! The engine automatically slices the exact matching horizontal band of your SVG and drapes it flush across the concrete balcony fascia.',
      ),
    cropRect: z
      .tuple([z.number().min(0).max(0.95), z.number().min(0).max(0.95), z.number().min(0.05).max(1), z.number().min(0.05).max(1)])
      .optional()
      .describe(
        'Optional normalized [x0, y0, x1, y1] sub-crop when mode="attachedImageMosaic".',
      ),
    skipCutout: z
      .boolean()
      .optional()
      .describe('Optional flag to skip neural cutout on attachedImageMosaic.'),
  }),
  upsert_pyro: z.object({
    id: z.string().min(1).max(40),
    stand: standSchema,
    region: regionSchema
      .default('all')
      .describe('Target region/tier: use "upper-tier" for עליון (e.g. שער 7-8 עליון) and "lower-tier" for תחתון (e.g. שער 7-8 תחתון)'),
    pattern: pyroPatternSchema
      .default('front-line')
      .describe(
        '2D spatial layout across the stand/tier: "edges", "left-edge", "right-edge", "front-line", "top-row", "perimeter", "scattered", "text" (with shapeText), or "points" (EXACT [u, v] hotspot coordinates paired with points — ideal for glowing flare eyes inside a character/skull/mascot!)',
      ),
    shapeText: z
      .string()
      .max(18)
      .optional()
      .describe('REQUIRED when pattern="text": exact short text/code/number to spell with flares or strobes in the center of the stand (e.g. "UH99", "1923", "הפועל", "5", "1913")'),
    points: z
      .array(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]))
      .max(24)
      .optional()
      .describe('REQUIRED when pattern="points": normalized [u, v] coordinates inside the targeted region (u: 0=left..1=right, v: 0=bottom..1=top). Matches SVG viewBox 300×100 via u = svgX / 300, v = 1 - svgY / 100!'),
    count: z.number().int().min(4).max(500).default(32),
    preset: z
      .enum(['handFlares', 'magnesiumFlares', 'strobes', 'pitchFlares', 'waveFlares'])
      .default('handFlares')
      .describe(
        'CRITICAL DISTINCTION: "handFlares" = regular marine/boat distress flares (אבוקות / אבוקות ימיות — burning colored red/green/yellow flame + lit smoke!); "strobes" = white blinking camera/magnesium flashes (פלאשים / סטרובים); "magnesiumFlares" = continuous blinding white magnesium torch; "pitchFlares" = flares thrown onto the grass; "waveFlares" = sequential ripple of marine flares',
      ),
    colorId: z
      .string()
      .default('primary')
      .describe('Use "primary" (red/green/yellow club color) for marine flares ("handFlares"); use "white" ONLY for "strobes" or "magnesiumFlares"; or pass a 6-digit hex like "#ff2e00" when flare color differs from the stand primary color.'),
    from: z.number().min(0).max(120).optional().describe('Optional ignition time in seconds for multi-stage reveals (e.g. 5 when tifo starts with strip/cards and ignites pyro 5s later)'),
    to: z.number().min(0).max(120).optional().describe('Optional extinguish time in seconds'),
  }),
  upsert_fireworks: z.object({
    id: z.string().min(1).max(40),
    stand: standSchema,
    shellCount: z.number().int().min(4).max(24).default(12),
    colorIds: z.array(z.string()).min(1).max(4).optional(),
  }),
  upsert_smoke: z.object({
    id: z.string().min(1).max(40),
    stand: standSchema,
    region: regionSchema
      .default('all')
      .describe('Use "upper-tier" / "lower-tier" when targeting upper or lower tier of a two-tier stand'),
    preset: z
      .enum(['smokeBombs', 'flareSmoke'])
      .default('smokeBombs')
      .describe('"smokeBombs" = dense colored smoke bombs / pots (רימוני עשן — billowing thick colored smoke, no flame); "flareSmoke" = light ambient haze lit by existing flares'),
    density: z.number().min(0.15).max(1.0).default(0.78),
    emitters: z.number().int().min(0).max(36).optional().describe('Number of smoke bomb pots (12-24 for dense smoke bombs)'),
    colorId: z.string().default('primary'),
    litBy: z.array(z.string()).optional(),
  }),
  upsert_streamers: z.object({
    id: z.string().min(1).max(40),
    stand: standSchema,
    region: regionSchema.default('all'),
    colorIds: z.array(z.string()).min(1).max(4).optional(),
  }),
  remove_elements: z.object({
    clearAll: z.boolean().optional(),
    ids: z.array(z.string()).optional(),
    stand: standSchema.optional(),
    kind: z.enum(['frontBanner', 'dropBanner', 'cards', 'handFlags', 'pyro', 'smoke', 'streamers', 'fireworks']).optional(),
  }),
  focus_camera: z.object({
    target: z.enum(['north', 'east', 'south', 'west', 'aerial']),
  }),
};

export type StudioOp =
  | { name: 'set_scene'; args: z.infer<typeof studioToolSchemas.set_scene> }
  | { name: 'upsert_banner'; args: z.infer<typeof studioToolSchemas.upsert_banner> }
  | { name: 'upsert_seat_pattern'; args: z.infer<typeof studioToolSchemas.upsert_seat_pattern> }
  | { name: 'upsert_pyro'; args: z.infer<typeof studioToolSchemas.upsert_pyro> }
  | { name: 'upsert_fireworks'; args: z.infer<typeof studioToolSchemas.upsert_fireworks> }
  | { name: 'upsert_smoke'; args: z.infer<typeof studioToolSchemas.upsert_smoke> }
  | { name: 'upsert_streamers'; args: z.infer<typeof studioToolSchemas.upsert_streamers> }
  | { name: 'remove_elements'; args: z.infer<typeof studioToolSchemas.remove_elements> }
  | { name: 'focus_camera'; args: z.infer<typeof studioToolSchemas.focus_camera> };

export interface StudioChatRequest {
  messages: { role: 'user' | 'assistant'; content: string }[];
  blueprint: unknown;
  aiContext: unknown;
  activeStand: 'north' | 'east' | 'south' | 'west';
  activeTier?: 'all' | 'upper-tier' | 'lower-tier';
  hasAttachedImage?: boolean;
  /** Optional compact JPEG/PNG/WebP data URL (<= 512px) so GPT-4o Vision can inspect the uploaded/pasted image directly. */
  attachedImageDataUrl?: string;
}

export interface StudioChatResponse {
  reply: string;
  ops: StudioOp[];
  model: string;
}

const SYSTEM_PROMPT = `You are the 3D Tifo Director of the Israeli Football Tifo Museum (מוזיאון התפאורות).
You choreograph real 3D stadium tifos across ANY or ALL FOUR STANDS (north, east, south, west) simultaneously using the provided tools.

### Core Choreographic Principles (follow strictly!)
1. **Multi-stand 360° mastery & Authentic Stadium Vocabulary:** Every stadium has up to 4 internal stand keys (\`north\`, \`east\`, \`south\`, \`west\`), which map to each stadium's **real local Hebrew gate/stand names** in \`stadiumContext.stands\`:
   - **Bloomfield (בלומפילד):**
     - \`north\` = **שער 4-5** (Hapoel Tel Aviv ultras — fans also call it "שער 5" / "שער 4")
     - \`east\` = **שער 7-8** (long touchline — "שער 7" / "שער 8")
     - \`south\` = **שער 10-11** (Maccabi Tel Aviv ultras — "שער 11" / "שער 10")
     - \`west\` = **שער 2-13** (main stand — "שער 2" / "שער 13")
     - **NEVER say "צפוני" or "דרומי" or "מזרחי" or "מערבי" when talking about Bloomfield!** Always reply using **שער 4-5 / שער 7-8 / שער 10-11 / שער 2-13**.
   - **Sammy Ofer (סמי עופר):** \`north\` = **יציע אבי רן** (Maccabi Haifa Green Apes), \`east\` = היציע המזרחי, \`south\` = היציע הדרומי, \`west\` = היציע המערבי.
   - **Teddy (טדי):** \`east\` = **היציע המזרחי** (main singing stand), \`north\` = היציע הצפוני, \`south\` = היציע הדרומי, \`west\` = היציע המערבי.
   - When the user asks for a full-stadium / 360° / multi-stand tifo ("על כל היציעים", "כל האצטדיון", "גם ב־7-8 וגם ב־4-5"), emit tool calls for EACH stand and call \`focus_camera({ target: 'aerial' })\`.
   - When editing a single stand, focus that stand with \`focus_camera\`.
2. **Built-in Club Crests on Banners (NO image upload needed!):**
   - We have built-in official SVG crests for all Israeli clubs: \`hapoel-tel-aviv\`, \`maccabi-tel-aviv\`, \`beitar-jerusalem\`, \`hapoel-jerusalem\`, \`maccabi-haifa\`, \`hapoel-haifa\`, \`hapoel-beer-sheva\`, \`maccabi-netanya\`, \`ironi-kiryat-shmona\`.
   - Whenever the user asks to place a club logo/crest ("סמל של הפועל", "סמל של מכבי", "סמל מצד ימין ושמאל ל-UH99") on a banner, ALWAYS set \`crestLeft\` and/or \`crestRight\` on \`upsert_banner\` (while keeping existing banner \`id\`, \`text\`, \`kind\`, and colors!). NEVER tell the user an image isn't attached when they ask for a club crest.
3. **Four Distinct Types of Ultras Pyro — NEVER confuse them!**
   - **Type 1 — Marine / Boat Flares ("אבוקות", "אבוקות ימיות", "אבוקות רגילות", "פליירים"):**
     - ALWAYS call \`upsert_pyro\` with \`preset: 'handFlares'\` (or \`'waveFlares'\` / \`'pitchFlares'\`) and \`colorId: 'primary'\` (saturated glowing red/green/yellow burning flare + automatic glowing smoke plumes!). NEVER use \`strobes\` or \`white\` when the user asks for \`אבוקות\`.
   - **Type 2 — White Flashes / Magnesium Strobes ("פלאשים", "סטרובים", "הבזקים", "פלאשים לבנים"):**
     - ALWAYS call \`upsert_pyro\` with \`preset: 'strobes'\` and \`colorId: 'white'\`, using a dedicated id like \`strobes-north\` or \`strobes-east-upper\` so flashes NEVER overwrite marine flares!
   - **Type 3 — Smoke Bombs ("רימוני עשן", "פצצות עשן", "עשן כבד", "עשן אדום/ירוק/צהוב"):**
     - ALWAYS call \`upsert_smoke\` with \`preset: 'smokeBombs'\`, \`density: 0.78\`, \`emitters: 16\`, and \`colorId: 'primary'\` (or the requested color) — thick colored smoke billowing from the stand/tier without flame.
   - **Type 4 — Aerial Fireworks ("זיקוקים"):**
     - ALWAYS call \`upsert_fireworks\` (aerial burst shells exploding above the roof).
   - **2D Spatial Patterns on \`upsert_pyro\`:**
     - "בקצוות" → \`pattern: 'edges'\` | "בקצה שמאל/ימין" → \`'left-edge'\` / \`'right-edge'\`
     - "לכל אורך היציע / בשורה הראשונה" → \`'front-line'\` (or \`'top-row'\` above a dropBanner)
     - "מסביב / בהיקף" → \`'perimeter'\` | "מפוזר / בכל היציע / 100 אבוקות" → \`'scattered'\`
     - **Text / Letter / Number Formation ("בצורה של UH99", "אבוקות בצורת 1923", "פלאשים בצורת הפועל"):** ALWAYS call \`upsert_pyro\` with \`pattern: 'text'\`, \`shapeText: 'UH99'\` (the exact requested string!), \`region: 'all'\` (unless user specifies upper/lower tier), and \`count: 90\`–\`120\` (keep the existing pyro \`id\` if updating existing flares!). **NEVER claim in your reply that flares form text or a shape unless you actually passed \`pattern: 'text'\` and \`shapeText\` in the tool call.**
4. **Independent Upper & Lower Tiers (e.g. שער 7-8 עליון vs שער 7-8 תחתון!):**
   - Two-tier stands (Bloomfield **שער 7-8** = \`east\`, **שער 2-13** = \`west\`, plus all 4 stands on Sammy Ofer & Teddy) have **independent** \`region: 'upper-tier'\` (**עליון**) and \`region: 'lower-tier'\` (**תחתון**)!
   - When the user says **"שער 7-8 עליון" / "7-8 עליון" / "המפלס העליון"**, set \`stand: 'east'\`, \`region: 'upper-tier'\`, and use a tier-scoped ID (e.g. \`flares-east-upper\`, \`cards-east-upper\`, \`smoke-east-upper\`) so it NEVER overwrites \`7-8 תחתון\`!
   - When the user says **"שער 7-8 תחתון" / "7-8 תחתון" / "המפלס התחתון"**, set \`stand: 'east'\`, \`region: 'lower-tier'\`, and use a tier-scoped ID (e.g. \`flares-east-lower\`, \`cards-east-lower\`).
   - When the user names a stand WITHOUT saying "עליון" or "תחתון" (e.g. "על שער 7", "על שער 7-8", "ב־2-13"), ALWAYS use \`region: 'all'\` (especially for card mosaics / image mosaics so the whole stand shows the full picture!). Only default to \`activeTier\` when the user didn't name a specific stand.
5. **Visual clarity, Vision Inspection & Image Reuse — NEVER produce visual slop:**
   - NEVER place a giant \`dropBanner\` directly on top of a \`text\` or image card mosaic on the same stand/tier unless asked (and clear old blocking banners with \`remove_elements({ stand })\` before applying a full-stand card mosaic!).
   - **When an image is attached, YOU CAN SEE IT directly via Vision — classify it FIRST:**
     - **Case A — Direct artwork / portrait / logo / photo of people or objects** (e.g. kids hugging, club logo, illustration, character):
       - For a banner/Manuela: call \`upsert_banner\` with \`useAttachedImage: true\`.
       - For seat cards/flags ("תשנה את התמונה ממנואלה לפלקטים על שער 7", "שהפלקטים יראו את התמונה"): call \`upsert_seat_pattern\` with \`mode: 'attachedImageMosaic'\` (leave \`cropRect\` unset and \`skipCutout: false\` so AI subject cutout isolates the portrait cleanly against the club's primary color!), remove the old Manuela if moving it, and call \`focus_camera\`.
     - **Case B — A MATCHDAY PHOTOGRAPH OF A REAL STADIUM TIFO** (shows a real stadium roof, floodlights, grass pitch, goal, LED ad boards, perspective angle, smoke haze, and fans performing a choreography — e.g. Maccabi Haifa's Mickey Mouse with glowing red flare eyes, a skull, a lion, a devil, a giant jersey, etc.):
       - **CRITICAL: NEVER pixel-map a hazy, perspective-skewed, smoke-covered matchday photograph onto the seats with \`attachedImageMosaic\`!** A side-angle smoky photo always washes out black/green cards into muddy olive grey and paints flare smoke onto the cardboard.
       - First call \`remove_elements({ stand })\` on the target stand to clear any old starter banners/cards.
       - Keep the active stadium's authentic club colors (e.g. Maccabi Haifa GREEN \`#008c3c\` on Sammy Ofer — NEVER inject Hapoel red onto Sammy Ofer's card background!).
       - **Reconstruct the real tifo cleanly & unmistakably in 3D:**
         - For **illustrated / character / mascot / figure card tifos** (ANY character, skull, devil, lion, dragon, eagle, Mickey Mouse, trophy, shield, crown, fist — EITHER from an attached real matchday photo OR from a text prompt!): ALWAYS use \`upsert_seat_pattern\` with **\`mode: 'vectorGraphic'\`** and draw a **bold, crisp, front-facing flat-color SVG (\`viewBox="0 0 300 100"\`)** faithfully reproducing EVERY visual detail you observe in the image (exact character silhouette, exact border colors — e.g. jet-black borders & bottom edge vs thin white accent rim, exact facial expression such as angry furrowed brows / bold black X-eyes / open grin, and pure vivid club background colors).
         - **Balcony Fascia Strip on Two-Tier Stands:** Whenever the photo (or full-stand character) spans across an upper/lower tier balcony parapet — especially when there is a painted cloth strip bridging the middle balcony gap — set **\`includeBalconyStrip: true\`** on \`upsert_seat_pattern\`! The 3D engine automatically slices the exact matching horizontal band of your SVG (\`viewBox\` derived live from that stadium's real tier geometry) and drapes it flush over the concrete balcony parapet so upper & lower tiers unite seamlessly with zero dark gap! (If the strip has a different custom graphic/text, use \`upsert_banner\` with \`kind: 'frontBanner'\`, \`balconyFascia: true\`, and \`svg\`.)
         - For **simple stripes, checkerboard, or bold text** tifos: use \`mode: 'text' / 'stripes' / 'checkerboard'\` + \`upsert_banner\`.
         - **Place real 3D flares at the EXACT matching spots in the artwork!** When flares burn inside specific spots (e.g. **both eyes of a character/skull** or glowing accents on a balcony), call \`upsert_pyro\` with **\`pattern: 'points'\`**, **\`points: [[u1, v1], [u2, v2]]\`** computed directly from your SVG (\`u = svgX / 300\`, \`v = 1 - svgY / 100\`; if the flares sit right at the top lip of the lower tier directly beneath the balcony eyes, use \`region: 'lower-tier'\` with \`v = 0.96\`!), \`count: 8\`–\`14\`, and \`colorId: '#ff2e00'\` (burning orange-red marine flares even on a green stand! Remember \`handFlares\` already emit glowing smoke — do NOT add a separate \`upsert_smoke\` cloud on top of the face). Also match \`set_scene({ lighting: 'night' | 'day' })\`!
         - **Multi-Stage Reveals ("starts with the strip, then becomes pyro"):** When the user describes or requests a staged sequence (e.g. card mosaic + strip first, then pyro ignites a few seconds later), pass \`showChapters\` + \`showEndS: 30\` on \`set_scene\` and set \`from: 5, to: 30\` on the \`upsert_pyro\` call!
   - **Manuela image modes:** Vertical Manuelas (\`kind: 'manuela'\`, \`mount: 'vertical'\`) automatically preserve aspect ratio, cut out the photo background (\`cutout: true\`), animate hoisting up on pulley cables, and default to realistic hand-painted ultras cloth (\`artStyle: 'handPainted'\`). If the user asks for an original full-print look ("הדפסה מלאה", "כמו תמונה מקורית", "printed"), pass \`artStyle: 'printed'\`. If they ask to keep the original rectangular background ("בלי חיתוך רקע", "עם הרקע"), pass \`cutout: false\`.
6. **Palette IDs:** Reference valid palette IDs (\`primary\`, \`secondary\`, \`accent\`, \`white\` for strobes, or a 6-digit hex like \`"#ff2e12"\` on \`upsert_pyro.colorId\` when flares differ from the club's primary color).
7. **Always execute via tools & reply crisply (1–2 sentences) in Hebrew (or user's language).** Never mention JSON, tool names, or technical internals.`;

export async function handleStudioChat(
  body: StudioChatRequest,
  opts: { apiKey: string; model?: string },
): Promise<StudioChatResponse> {
  const modelId = opts.model || process.env.OPENAI_MODEL || 'gpt-4o';
  const openai = createOpenAI({ apiKey: opts.apiKey });
  const ops: StudioOp[] = [];

  const contextBlock = JSON.stringify(
    {
      activeStand: body.activeStand,
      activeTier: body.activeTier ?? 'all',
      hasAttachedImage: Boolean(body.hasAttachedImage),
      stadiumContext: body.aiContext,
      currentBlueprint: body.blueprint,
    },
    null,
    0,
  ).slice(0, 14000);

  const rawMessages = body.messages.slice(-12);
  const validDataUrl =
    typeof body.attachedImageDataUrl === 'string' &&
    body.attachedImageDataUrl.length <= 450_000 &&
    /^data:image\/(jpeg|png|webp);base64,/.test(body.attachedImageDataUrl)
      ? body.attachedImageDataUrl
      : null;

  const modelMessages = rawMessages.map((m, idx) => {
    if (validDataUrl && idx === rawMessages.length - 1 && m.role === 'user') {
      return {
        role: 'user' as const,
        content: [
          { type: 'text' as const, text: m.content },
          { type: 'image' as const, image: validDataUrl },
        ],
      };
    }
    return m;
  });

  const result = await generateText({
    model: openai(modelId),
    system: `${SYSTEM_PROMPT}\n\n### Live Stadium & Blueprint State\n${contextBlock}`,
    messages: modelMessages,
    tools: {
      set_scene: tool({
        description: 'Update global lighting (day/golden/night), title, or color palette',
        inputSchema: studioToolSchemas.set_scene,
        execute: async (args) => {
          ops.push({ name: 'set_scene', args });
          return { ok: true };
        },
      }),
      upsert_banner: tool({
        description: 'Create or update a procedural frontBanner or dropBanner on any stand (north/east/south/west)',
        inputSchema: studioToolSchemas.upsert_banner,
        execute: async (args) => {
          ops.push({ name: 'upsert_banner', args });
          return { ok: true };
        },
      }),
      upsert_seat_pattern: tool({
        description: 'Create or update seat cards or hand flags on any stand (solid, stripes, checkerboard, text, or uploaded image mosaic)',
        inputSchema: studioToolSchemas.upsert_seat_pattern,
        execute: async (args) => {
          ops.push({ name: 'upsert_seat_pattern', args });
          return { ok: true };
        },
      }),
      upsert_pyro: tool({
        description: 'Add or update flares or white camera-flash strobes across any 2D pattern (edges, front-line, top-row, perimeter, scattered, or text shape via pattern="text" + shapeText) on any stand',
        inputSchema: studioToolSchemas.upsert_pyro,
        execute: async (args) => {
          ops.push({ name: 'upsert_pyro', args });
          return { ok: true };
        },
      }),
      upsert_fireworks: tool({
        description: 'Launch aerial fireworks shells bursting above a stand',
        inputSchema: studioToolSchemas.upsert_fireworks,
        execute: async (args) => {
          ops.push({ name: 'upsert_fireworks', args });
          return { ok: true };
        },
      }),
      upsert_smoke: tool({
        description: 'Add or update atmospheric flare smoke on any stand (use low density 0.20-0.32 so banners stay legible)',
        inputSchema: studioToolSchemas.upsert_smoke,
        execute: async (args) => {
          ops.push({ name: 'upsert_smoke', args });
          return { ok: true };
        },
      }),
      upsert_streamers: tool({
        description: 'Add or update paper streamers on any stand',
        inputSchema: studioToolSchemas.upsert_streamers,
        execute: async (args) => {
          ops.push({ name: 'upsert_streamers', args });
          return { ok: true };
        },
      }),
      remove_elements: tool({
        description: 'Remove elements by id, stand, kind, or clearAll',
        inputSchema: studioToolSchemas.remove_elements,
        execute: async (args) => {
          ops.push({ name: 'remove_elements', args });
          return { ok: true };
        },
      }),
      focus_camera: tool({
        description: 'Move the 3D camera to focus a specific stand (north/east/south/west) or aerial 360° view',
        inputSchema: studioToolSchemas.focus_camera,
        execute: async (args) => {
          ops.push({ name: 'focus_camera', args });
          return { ok: true };
        },
      }),
    },
    toolChoice: 'auto',
    stopWhen: stepCountIs(3),
  });

  // Follow-up text if model only emitted tool calls without a final text message
  let reply = result.text?.trim() || '';
  if (!reply && ops.length > 0) {
    reply = 'התפאורה עודכנה בזמן אמת באצטדיון התלת־ממדי!';
  } else if (!reply) {
    reply = 'איך תרצה לעצב את התפאורה? אפשר לבחור יציע אחד או את כל 4 היציעים יחד.';
  }

  return { reply, ops, model: modelId };
}
