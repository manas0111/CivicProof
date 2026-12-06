import { GoogleGenAI, Type } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const MODEL = "gemini-3.5-flash-lite";

async function generateWithRetry(params, maxAttempts = 3) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await ai.models.generateContent(params);
    } catch (err) {
      const retryable = err?.status === 503 || err?.status === 429;
      if (!retryable || attempt === maxAttempts) throw err;
      const delayMs = attempt * 2000;
      console.warn(`Gemini ${err.status}, retrying in ${delayMs}ms (attempt ${attempt}/${maxAttempts})...`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

/**
 * Extracts a structured eligibility rulebook from raw policy circular text.
 */
export async function extractRulebookFromPolicy(policyText) {
  const response = await generateWithRetry({
    model: MODEL,
    contents: `Extract the eligibility rules from this government policy circular into structured JSON:\n\n${policyText}`,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          scheme_code: { type: Type.STRING },
          title: { type: Type.STRING },
          department: { type: Type.STRING },
          rules: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                field: { type: Type.STRING },
                operator: {
                  type: Type.STRING,
                  enum: ["==", "!=", "<=", ">=", "<", ">", "in"],
                },
                value: { type: Type.STRING },
                hard_requirement: { type: Type.BOOLEAN },
                description: { type: Type.STRING },
              },
              required: ["id", "field", "operator", "value", "hard_requirement", "description"],
            },
          },
        },
        required: ["scheme_code", "title", "department", "rules"],
      },
    },
  });

  return JSON.parse(response.text);
}

/**
 * Extracts structured citizen claims from raw document text or self-declared input.
 */
export async function extractCitizenClaims(documentText) {
  const response = await generateWithRetry({
    model: MODEL,
    contents: `Extract structured applicant claims from this citizen document text. Use null for any field not mentioned:\n\n${documentText}`,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          full_name: { type: Type.STRING, nullable: true },
          age: { type: Type.NUMBER, nullable: true },
          annual_income: { type: Type.NUMBER, nullable: true },
          domicile_state: { type: Type.STRING, nullable: true },
          category: { type: Type.STRING, nullable: true },
          has_ration_card: { type: Type.BOOLEAN, nullable: true },
        },
      },
    },
  });

  return JSON.parse(response.text);
}