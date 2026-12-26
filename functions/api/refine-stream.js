/**
 * @file functions/api/refine-stream.js
 * @summary Cloudflare Pages Function: SSE Edge Proofreader Proxy.
 * @version 10.0.0
 *
 * UUIDv7: 019ad08c-0a1b-7019-9f76-8812a3d0012f
 * SemVer: 10.0.0
 * Timestamp (UTC): 2026-12-26T12:38:00Z
 */

export async function onRequestPost(context) {
  const { request, env } = context;

  const contentType = request.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    return new Response(JSON.stringify({ error: 'Expected application/json' }), { status: 400 });
  }

  try {
    const body = await request.json();
    const { id, trigger_tag, transcript_raw, telemetry } = body;

    if (!transcript_raw) {
      return new Response(JSON.stringify({ error: 'Missing transcript_raw' }), { status: 400 });
    }

    let cleanText = transcript_raw.trim();

    // If Cloudflare Workers AI binding is present:
    if (env.AI) {
      const aiResponse = await env.AI.run('@cf/meta/llama-3.1-8b-instruct', {
        messages: [
          {
            role: 'system',
            content: `You are an edge transcription proofreader. Punctuate, capitalize, and format text under trigger tag "${trigger_tag}". Return only clean text.`
          },
          { role: 'user', content: transcript_raw }
        ]
      });
      cleanText = aiResponse.response || cleanText;
    } else {
      // Deterministic offline rule fallback
      cleanText = cleanText.charAt(0).toUpperCase() + cleanText.slice(1);
      if (!/[.!?]$/.test(cleanText)) cleanText += '.';
    }

    return new Response(JSON.stringify({
      id,
      clean_text: cleanText,
      processed_at: new Date().toISOString()
    }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
}\n