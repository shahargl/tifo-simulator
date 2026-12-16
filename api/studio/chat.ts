import { handleStudioChat, type StudioChatRequest } from '../../src/studio/server/chat-handler';

export const config = {
  maxDuration: 45,
};

export default async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      },
    });
  }
  if (req.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: 'OPENAI_API_KEY is not configured on the server', code: 'MISSING_API_KEY' },
      { status: 503 },
    );
  }

  try {
    const body = (await req.json()) as StudioChatRequest;
    if (!Array.isArray(body?.messages) || body.messages.length === 0) {
      return Response.json({ error: 'Missing messages array' }, { status: 400 });
    }
    const result = await handleStudioChat(body, { apiKey });
    return Response.json(result, {
      headers: { 'Access-Control-Allow-Origin': '*' },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'AI director request failed';
    return Response.json({ error: message }, { status: 500 });
  }
}
