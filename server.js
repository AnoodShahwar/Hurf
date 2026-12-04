// Step 1: Load environment variables from the .env file into process.env.
// This keeps GEMINI_API_KEY on the backend server only (never sent to the browser).
require('dotenv').config({ quiet: true });

const path = require('path');
const express = require('express');
const multer = require('multer');
const { GoogleGenAI, Type, ThinkingLevel } = require('@google/genai');

// Step 2: Check that GEMINI_API_KEY is available before starting the server.
if (!process.env.GEMINI_API_KEY) {
  console.error('Error: GEMINI_API_KEY is missing from .env');
  process.exit(1);
}

// Step 3: Initialize the Express app and the Google GenAI client.
// GoogleGenAI() automatically reads process.env.GEMINI_API_KEY.
const app = express();
const ai = new GoogleGenAI({});

// Primary model first, followed by backup model.
const GEMINI_MODELS = ['gemini-4-hydrogen', 'gemini-3.6-flash'];
const REQUEST_TIMEOUT_MS = 90_000; // 90 seconds per attempt
const TOTAL_UPLOAD_TIMEOUT_MS = 180_000; // 3 minutes total limit per upload
const RETRY_DELAYS_MS = [2000]; // 1 retry per model for 503/timeout (wait at least 2s)
const MIN_REQUEST_INTERVAL_MS = 12_500; // >= 12.5s between Gemini calls (< 5 requests/minute)
const THINKING_LEVEL = ThinkingLevel.LOW; // Lower thinking level for faster prescription reading

let nextRequestAllowedAt = 0;

function resetRateLimiter() {
  nextRequestAllowedAt = 0;
}

// Step 4: Configure Multer to accept one uploaded image in memory (up to 15 MB).
// Keeping it in memory means we don't save patient prescription photos to disk.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Please upload an image file (JPG, PNG, WEBP, etc.).'));
    }
  },
});

// Step 5: Serve the frontend files from "public" and parse JSON bodies for /api/explain.
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json({ limit: '1mb' }));

// Step 6: Define the exact JSON structure we want Gemini to return.
const prescriptionSchema = {
  type: Type.OBJECT,
  properties: {
    medicines: {
      type: Type.ARRAY,
      description: 'List of medicines written on the prescription.',
      items: {
        type: Type.OBJECT,
        properties: {
          name_as_written: {
            type: Type.STRING,
            description: 'Medicine name transcribed strictly as written, without guessing or correcting.',
          },
          strength: {
            type: Type.STRING,
            description: 'Strength/concentration as written (e.g. "500 mg"), or "" if not written.',
          },
          dosing_as_written: {
            type: Type.STRING,
            description: 'Dosing instructions as written (e.g. "1 tab BD", "1+0+1"), or "" if not written.',
          },
          duration: {
            type: Type.STRING,
            description: 'Duration as written (e.g. "5 days"), or "" if not written.',
          },
          status: {
            type: Type.STRING,
            enum: ['ok', 'please_check', 'crossed_out'],
            description:
              'ok if clearly legible, please_check if anything is unclear or hard to read, crossed_out if struck through.',
          },
        },
        required: ['name_as_written', 'strength', 'dosing_as_written', 'duration', 'status'],
      },
    },
    other_instructions: {
      type: Type.ARRAY,
      description: 'Any other non-medicine instructions, notes, or advice written on the prescription.',
      items: { type: Type.STRING },
    },
  },
  required: ['medicines', 'other_instructions'],
};

// Step 7: Instructions that tell Gemini how to read Pakistani handwritten prescriptions safely.
const PRESCRIPTION_PROMPT = `You are reading a photo of a handwritten medical prescription from Pakistan.

Extract the medicines and any other written instructions into JSON matching the schema.

STRICT SAFETY RULES:
1. NEVER guess, auto-correct, or invent a medicine name. Transcribe the letters strictly as written on the page.
2. If any part of a medicine line (name, strength, dosing, or duration) is unclear, smudged, ambiguous, or hard to read, do NOT guess what it probably is — write only what you can clearly see (or "[unclear]" if unreadable) and set status to "please_check".
3. If a medicine line is crossed out, struck through, or scribbled over, still include it and set status to "crossed_out".
4. Only set status to "ok" if the entire medicine entry is clearly legible and not crossed out.
5. Keep abbreviations as written (for example: Tab, Cap, Syr, Inj, OD, BD, TDS, QID, HS, SOS, 1+0+1).
6. Put non-medicine instructions (for example: "take after meals", "follow up in 5 days", lab tests, general advice) into other_instructions.
7. If a field such as strength, dosing, or duration is not written for a medicine, return an empty string "" for that field.`;

// Helper: pause for a given number of milliseconds (used between retries)
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Helper: classify errors into quota, busy, timeout, network, or other for clean logging
function classifyError(err) {
  if (!err) return 'other';

  const status = err.status || err.code;
  const msg = String(err.message || '').toLowerCase();
  const causeCode = String(err.cause?.code || err.code || '').toUpperCase();

  if (
    status === 429 ||
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota')
  ) {
    return 'quota';
  }

  if (
    err.isTimeout ||
    err.isTotalTimeout ||
    err.name === 'AbortError' ||
    msg.includes('timed out') ||
    msg.includes('aborted')
  ) {
    return 'timeout';
  }

  if (
    status === 503 ||
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand')
  ) {
    return 'busy';
  }

  const networkCodes = ['ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN'];
  if (
    networkCodes.includes(causeCode) ||
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    msg.includes('econn') ||
    msg.includes('enotfound') ||
    msg.includes('socket')
  ) {
    return 'network';
  }

  return 'other';
}

// Helper: only retry/fall back for 503 (busy) or timeouts — never for quota (429) or other errors
function isRetryableError(err) {
  const type = classifyError(err);
  return type === 'busy' || type === 'timeout';
}

// JSON schema for /api/explain: plain-language bilingual (English + Urdu) explanation
const explanationSchema = {
  type: Type.OBJECT,
  properties: {
    medicines: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name_as_written: {
            type: Type.STRING,
            description: 'Medicine name exactly as written on the confirmed list.',
          },
          urdu_name: {
            type: Type.STRING,
            description: 'Urdu-script spelling/transliteration of the medicine name.',
          },
          likely_active_ingredient: {
            type: Type.STRING,
            description:
              'Likely active ingredient, always labeled as likely and never stated as certain (or marked uncertain).',
          },
          dosing_and_duration_en: {
            type: Type.STRING,
            description: 'Prescription dosing and duration in plain English words.',
          },
          dosing_and_duration_ur: {
            type: Type.STRING,
            description: 'Prescription dosing and duration in plain Urdu script.',
          },
          general_use_en: {
            type: Type.STRING,
            description: 'What this medicine is generally used for in plain English (never diagnose).',
          },
          general_use_ur: {
            type: Type.STRING,
            description: 'What this medicine is generally used for in plain Urdu script (never diagnose).',
          },
          common_cautions_en: {
            type: Type.STRING,
            description: 'Common cautions in plain English (never suggest changing a dose).',
          },
          common_cautions_ur: {
            type: Type.STRING,
            description: 'Common cautions in plain Urdu script (never suggest changing a dose).',
          },
          uncertain: {
            type: Type.BOOLEAN,
            description: 'True if the name, active ingredient, dosing, or duration is uncertain.',
          },
          uncertainty_note_en: {
            type: Type.STRING,
            description: 'Short English note about what needs double-checking, or "" if clear.',
          },
          uncertainty_note_ur: {
            type: Type.STRING,
            description: 'Short Urdu-script note about what needs double-checking, or "" if clear.',
          },
        },
        required: [
          'name_as_written',
          'urdu_name',
          'likely_active_ingredient',
          'dosing_and_duration_en',
          'dosing_and_duration_ur',
          'general_use_en',
          'general_use_ur',
          'common_cautions_en',
          'common_cautions_ur',
          'uncertain',
          'uncertainty_note_en',
          'uncertainty_note_ur',
        ],
      },
    },
    other_instructions_summary_en: {
      type: Type.ARRAY,
      description: 'Plain English summary of the other instructions from the prescription.',
      items: { type: Type.STRING },
    },
    other_instructions_summary_ur: {
      type: Type.ARRAY,
      description: 'Plain Urdu-script summary of the other instructions from the prescription.',
      items: { type: Type.STRING },
    },
  },
  required: ['medicines', 'other_instructions_summary_en', 'other_instructions_summary_ur'],
};

function buildExplainPrompt(medicines, otherInstructions) {
  return `You are helping a patient in Pakistan understand a handwritten prescription that has already been transcribed.

Here is the confirmed prescription JSON (crossed-out medicines have already been removed):
${JSON.stringify({ medicines, other_instructions: otherInstructions }, null, 2)}

Return JSON matching the schema with plain-language explanations in both English and Urdu (written in Urdu script, NOT Roman Urdu).

STRICT SAFETY RULES:
1. Keep name_as_written identical to the input medicine name.
2. Provide urdu_name: an Urdu-script spelling/transliteration of the medicine name.
3. For likely_active_ingredient, ALWAYS label it as likely and NEVER state it as certain (for example: "Likely: Amoxicillin + Clavulanic acid (confirm on box)"). If the name is unclear or not recognized with confidence, say "Uncertain — please verify on the box or with a pharmacist" and set uncertain to true.
4. Translate ONLY the prescription's written dosing and duration into plain English (dosing_and_duration_en) and Urdu (dosing_and_duration_ur). If dosing or duration is missing or unclear, state clearly that it was not clearly written and set uncertain to true.
5. Explain what the medicine is generally used for (general_use_en, general_use_ur) and common cautions (common_cautions_en, common_cautions_ur) in simple everyday words.
6. NEVER diagnose any illness or condition for the patient.
7. NEVER suggest changing, increasing, reducing, or stopping a dose.
8. If the medicine's status is "please_check" or anything is ambiguous/uncertain, set uncertain to true and explain what to check in uncertainty_note_en and uncertainty_note_ur; otherwise set uncertain to false and leave both notes as "".
9. Summarize other_instructions in plain English (other_instructions_summary_en) and Urdu script (other_instructions_summary_ur), or return empty arrays if there are none.`;
}

// Helper: call one Gemini model with a per-attempt timeout (90s, or remaining total upload time)
async function callGeminiWithTimeout({ model, contents, responseSchema, timeoutMs }) {
  const controller = new AbortController();
  let timeoutId;

  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      controller.abort();
      const timeoutErr = new Error(
        `Request to ${model} timed out after ${Math.round(timeoutMs / 1000)} seconds.`
      );
      timeoutErr.isTimeout = true;
      reject(timeoutErr);
    }, timeoutMs);
  });

  try {
    // Google Search grounding is OFF because no search tool is passed in config.
    const apiCall = ai.models.generateContent({
      model,
      contents,
      config: {
        abortSignal: controller.signal,
        temperature: 0.1,
        thinkingConfig: { thinkingLevel: THINKING_LEVEL },
        responseMimeType: 'application/json',
        responseSchema,
      },
    });

    const response = await Promise.race([apiCall, timeoutPromise]);
    return JSON.parse(response.text);
  } finally {
    clearTimeout(timeoutId);
  }
}

// Helper: space Gemini API calls so we stay strictly under 5 requests per minute
async function waitForRateLimitSlot({ deadline, isCancelled, minIntervalMs }) {
  const now = Date.now();
  const waitMs = Math.max(0, nextRequestAllowedAt - now);

  if (now + waitMs >= deadline) {
    const totalErr = new Error('Total upload time limit (3 minutes) reached.');
    totalErr.isTotalTimeout = true;
    throw totalErr;
  }

  // Reserve the next slot immediately so concurrent requests stay spaced apart too
  nextRequestAllowedAt = now + waitMs + minIntervalMs;

  if (waitMs > 0) {
    await sleep(waitMs);
    if (isCancelled()) {
      throw new Error('Request cancelled by client.');
    }
  }
}

// Shared helper: run any Gemini JSON task with model fallback, 1 retry on 503/timeout,
// no retry on 429 (moves to next model), rate-limit spacing, and 3-minute total cap.
async function runGeminiWithPolicy({
  contents,
  responseSchema,
  taskName,
  onStatus,
  isCancelled,
  minIntervalMs = MIN_REQUEST_INTERVAL_MS,
}) {
  const deadline = Date.now() + TOTAL_UPLOAD_TIMEOUT_MS;
  const modelErrors = [];
  let lastError = null;

  for (let modelIndex = 0; modelIndex < GEMINI_MODELS.length; modelIndex++) {
    const model = GEMINI_MODELS[modelIndex];
    const maxAttempts = 1 + RETRY_DELAYS_MS.length;
    let modelErrorType = 'other';

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (isCancelled()) {
        throw new Error('Request cancelled by client.');
      }

      await waitForRateLimitSlot({ deadline, isCancelled, minIntervalMs });

      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        const totalErr = new Error('Total upload time limit (3 minutes) reached.');
        totalErr.isTotalTimeout = true;
        throw totalErr;
      }

      const attemptTimeoutMs = Math.min(REQUEST_TIMEOUT_MS, remainingMs);
      const attemptStart = Date.now();

      try {
        console.log(`Calling Gemini model "${model}" for ${taskName} (attempt ${attempt}/${maxAttempts})...`);
        const result = await callGeminiWithTimeout({
          model,
          contents,
          responseSchema,
          timeoutMs: attemptTimeoutMs,
        });
        const elapsedSec = ((Date.now() - attemptStart) / 1000).toFixed(1);
        console.log(
          `${taskName} succeeded using model: ${model} (attempt ${attempt}, ${elapsedSec}s)`
        );
        return { data: result, model };
      } catch (err) {
        lastError = err;
        const elapsedSec = ((Date.now() - attemptStart) / 1000).toFixed(1);
        const errorType = classifyError(err);
        modelErrorType = errorType;
        console.warn(
          `Error [${errorType}] on model "${model}" (${taskName}) attempt ${attempt} after ${elapsedSec}s: ${err.message}`
        );

        // On 429 quota error: do NOT retry this model, move on to the next model in the list
        if (errorType === 'quota') {
          break;
        }

        // Keep retries only for 503 (busy) and timeouts; stop immediately for network/other errors
        if (errorType !== 'busy' && errorType !== 'timeout') {
          throw err;
        }

        // If we still have a retry left on this model and enough time before the 3-minute limit
        if (attempt <= RETRY_DELAYS_MS.length) {
          const waitMs = RETRY_DELAYS_MS[attempt - 1];
          if (Date.now() + waitMs >= deadline) {
            const totalErr = new Error('Total upload time limit (3 minutes) reached.');
            totalErr.isTotalTimeout = true;
            throw totalErr;
          }
          onStatus('Hurf is busy, trying again...');
          await sleep(waitMs);
        }
      }
    }

    modelErrors.push(modelErrorType);

    // Before trying a fallback model, confirm we still have time within the 3-minute limit
    if (modelIndex < GEMINI_MODELS.length - 1) {
      if (Date.now() >= deadline) {
        const totalErr = new Error('Total upload time limit (3 minutes) reached.');
        totalErr.isTotalTimeout = true;
        throw totalErr;
      }
      const nextModel = GEMINI_MODELS[modelIndex + 1];
      console.warn(`Falling back from "${model}" to "${nextModel}"...`);
      onStatus('Hurf is busy, trying a backup reader...');
    }
  }

  // Only show the daily-limit message when EVERY model in the list returned a quota error
  const allQuotaExceeded =
    modelErrors.length === GEMINI_MODELS.length &&
    modelErrors.every((type) => type === 'quota');

  if (allQuotaExceeded) {
    const quotaErr = new Error('All models hit their daily quota limit.');
    quotaErr.isAllQuotaExceeded = true;
    throw quotaErr;
  }

  throw lastError || new Error('All Gemini models failed.');
}

// Task 1: Read handwritten prescription from an uploaded image buffer
async function analyzePrescription({ buffer, mimetype, onStatus, isCancelled, minIntervalMs }) {
  const base64Image = buffer.toString('base64');
  return runGeminiWithPolicy({
    contents: [
      PRESCRIPTION_PROMPT,
      {
        inlineData: {
          mimeType: mimetype,
          data: base64Image,
        },
      },
    ],
    responseSchema: prescriptionSchema,
    taskName: 'Prescription read',
    onStatus,
    isCancelled,
    minIntervalMs,
  });
}

// Task 2: Explain confirmed medicines (skipping crossed_out) and other instructions
async function explainPrescription({
  medicines,
  otherInstructions,
  onStatus,
  isCancelled,
  minIntervalMs,
}) {
  // Always skip crossed_out medicines before sending to Gemini
  const activeMedicines = (Array.isArray(medicines) ? medicines : []).filter(
    (med) => med && med.status !== 'crossed_out'
  );
  const instructions = Array.isArray(otherInstructions) ? otherInstructions : [];

  return runGeminiWithPolicy({
    contents: [buildExplainPrompt(activeMedicines, instructions)],
    responseSchema: explanationSchema,
    taskName: 'Prescription explain',
    onStatus,
    isCancelled,
    minIntervalMs,
  });
}

// Shared Express response helper supporting both NDJSON streaming and plain JSON
async function handleGeminiEndpoint(req, res, { runTask, taskLabel, busyErrorMessage }) {
  const wantsStream = (req.headers.accept || '').includes('application/x-ndjson');
  let clientDisconnected = false;

  res.on('close', () => {
    if (!res.writableFinished) {
      clientDisconnected = true;
    }
  });

  const writeStreamLine = (payload) => {
    if (wantsStream && !clientDisconnected && !res.writableEnded) {
      res.write(JSON.stringify(payload) + '\n');
    }
  };

  if (wantsStream) {
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }
  }

  try {
    const { data } = await runTask({
      onStatus: (message) => writeStreamLine({ type: 'status', message }),
      isCancelled: () => clientDisconnected,
    });

    if (wantsStream) {
      writeStreamLine({ type: 'result', data });
      return res.end();
    }
    return res.json(data);
  } catch (err) {
    const isAllQuota = Boolean(err && err.isAllQuotaExceeded);
    const errorType = isAllQuota ? 'quota' : classifyError(err);
    console.error(`${taskLabel} failed [${errorType}]: ${err.message}`);

    const friendlyError = isAllQuota
      ? 'Hurf has reached its daily usage limit. Please try again later.'
      : busyErrorMessage;
    const retryable = !isAllQuota;

    if (wantsStream) {
      writeStreamLine({ type: 'error', error: friendlyError, retryable });
      return res.end();
    }
    return res.status(isAllQuota ? 429 : 503).json({ error: friendlyError, retryable });
  }
}

// Step 8a: Backend endpoint that receives the photo and calls Gemini to read it.
app.post('/api/read-prescription', upload.single('photo'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No photo was uploaded.' });
  }

  return handleGeminiEndpoint(req, res, {
    taskLabel: 'Prescription read',
    busyErrorMessage:
      'Hurf could not read this prescription right now because the service is busy or timed out. Please tap Retry.',
    runTask: ({ onStatus, isCancelled }) =>
      analyzePrescription({
        buffer: req.file.buffer,
        mimetype: req.file.mimetype,
        onStatus,
        isCancelled,
      }),
  });
});

// Step 8b: Backend endpoint that explains confirmed medicines (excluding crossed_out) in English & Urdu.
app.post('/api/explain', async (req, res) => {
  const body = req.body || {};
  const medicines = Array.isArray(body.medicines) ? body.medicines : null;
  const otherInstructions = Array.isArray(body.other_instructions)
    ? body.other_instructions
    : [];

  if (!medicines) {
    return res.status(400).json({ error: 'Missing medicines list.', retryable: false });
  }

  const activeMedicines = medicines.filter((med) => med && med.status !== 'crossed_out');
  if (activeMedicines.length === 0 && otherInstructions.length === 0) {
    return res.status(400).json({
      error: 'There are no active medicines or instructions to explain.',
      retryable: false,
    });
  }

  return handleGeminiEndpoint(req, res, {
    taskLabel: 'Prescription explain',
    busyErrorMessage:
      'Hurf could not explain this prescription right now because the service is busy or timed out. Please tap Retry.',
    runTask: ({ onStatus, isCancelled }) =>
      explainPrescription({
        medicines: activeMedicines,
        otherInstructions,
        onStatus,
        isCancelled,
      }),
  });
});

// Step 9: Friendly error handler for Multer upload errors (e.g. file too large).
app.use((err, _req, res, _next) => {
  return res.status(400).json({
    error: err.message || 'Invalid file upload.',
  });
});

// Step 10: Start listening for requests when run directly (`node server.js`).
// Binding to 0.0.0.0 lets you open the app from your phone on the same Wi-Fi!
const PORT = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Hurf server is running at http://localhost:${PORT}`);
  });
}

module.exports = {
  app,
  ai,
  GEMINI_MODELS,
  MIN_REQUEST_INTERVAL_MS,
  analyzePrescription,
  explainPrescription,
  classifyError,
  isRetryableError,
  resetRateLimiter,
};
