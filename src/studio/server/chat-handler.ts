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
    useAttachedImage: z.boolean().optional(),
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
    mode: z.enum(['solid', 'stripes', 'checkerboard', 'text', 'attachedImageMosaic']),
    colorIds: z.array(z.string()).min(1).max(6).optional(),
    orientation: z.enum(['vertical', 'horizontal']).optional(),
    stripes: z.number().int().min(2).max(24).optional(),
    cols: z.number().int().min(2).max(24).optional(),
    rowsCount: z.number().int().min(2).max(12).optional(),
    text: z.string().max(24).optional(),
    fgColorId: z.string().optional(),
    bgColorId: z.string().optional(),
  }),
  upsert_pyro: z.object({
    id: z.string().min(1).max(40),
    stand: standSchema,
    region: regionSchema.default('all'),
    pattern: pyroPatternSchema
      .default('front-line')
      .describe(
        '2D spatial layout across the stand: "edges" (vertical curtains on BOTH left & right edges), "left-edge", "right-edge", "front-line" (full width front edge including outer corner blocks), "top-row" (full width top row above banners), "perimeter" (all 4 sides framing the stand), "scattered" (2D scatter across entire stand)',
      ),
    count: z.number().int().min(4).max(100).default(32),
    preset: z.enum(['handFlares', 'magnesiumFlares', 'strobes', 'pitchFlares', 'waveFlares']).default('handFlares'),
    colorId: z.string().default('primary').describe('Use "white" for camera-flash strobes or magnesium flares; "primary" for red/club flares'),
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
    region: regionSchema.default('all'),
    density: z.number().min(0.1).max(0.75).default(0.24),
    colorId: z.string().default('secondary'),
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
  hasAttachedImage?: boolean;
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
3. **2D Pyro, Flashes/Strobes & Fireworks — place them EXACTLY where requested!**
   - ALWAYS pick the right \`pattern\` on \`upsert_pyro\`:
     - "בקצוות" (at the edges/wings) → \`pattern: 'edges'\`, \`count: 48\` (vertical curtains up BOTH left & right edges from bottom to top!)
     - "בקצה שמאל" / "בקצה ימין" → \`pattern: 'left-edge'\` / \`'right-edge'\`, \`count: 28\`
     - "לכל אורך היציע / שער 5" → \`pattern: 'front-line'\` (or \`'top-row'\` if a dropBanner covers lower rows so flares aren't hidden under the banner!), \`count: 36\`
     - "מסביב לכל היציע / היקף" → \`pattern: 'perimeter'\`, \`count: 56\`
     - "מפוזר בכל היציע / בכל שער 5" → \`pattern: 'scattered'\`, \`count: 48\`
   - For **flashes / strobes ("פלאשים", "סטרובים", "הבזקים")**: ALWAYS use \`preset: 'strobes'\` with \`colorId: 'white'\` (blinding bright white flashes!) AND give them a dedicated id like \`strobes-north\` so adding flashes NEVER overwrites existing red flares (\`pyro-north\`)!
   - For **aerial fireworks ("זיקוקים")**: call \`upsert_fireworks\`.
4. **Visual clarity — NEVER produce visual slop:**
   - NEVER place a giant \`dropBanner\` directly on top of a \`text\` card mosaic on the same stand unless asked.
   - Keep \`smoke\` tasteful and translucent (\`density: 0.20\` to \`0.32\`) so flares glow vividly without turning the stand into an opaque cloud.
   - When the user attaches an image (\`hasAttachedImage: true\`), use \`useAttachedImage: true\` on \`upsert_banner\` OR \`mode: 'attachedImageMosaic'\` on \`upsert_seat_pattern\`.
5. **Palette IDs:** Reference valid palette IDs (\`primary\`, \`secondary\`, \`accent\`, or \`white\` for blinding white strobes/magnesium).
6. **Always execute via tools & reply crisply (1–2 sentences) in Hebrew (or user's language).** Never mention JSON, tool names, or technical internals.`;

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
      hasAttachedImage: Boolean(body.hasAttachedImage),
      stadiumContext: body.aiContext,
      currentBlueprint: body.blueprint,
    },
    null,
    0,
  ).slice(0, 14000);

  const result = await generateText({
    model: openai(modelId),
    system: `${SYSTEM_PROMPT}\n\n### Live Stadium & Blueprint State\n${contextBlock}`,
    messages: body.messages.slice(-12),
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
        description: 'Add or update flares or white camera-flash strobes across any 2D pattern (edges, front-line, top-row, perimeter, scattered) on any stand',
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
