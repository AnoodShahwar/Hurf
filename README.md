<div align="center">

# 💊 Hurf

### Doctor's handwriting, decoded.

**Snap a photo of a handwritten prescription. Hurf reads every line, lets you fix mistakes, then explains each medicine in simple English or اردو.**

[![Live Demo](https://img.shields.io/badge/Live_Demo-Try_Hurf-0F6B5E?style=for-the-badge)](https://hurf-504563075570.europe-west1.run.app)
[![Platform](https://img.shields.io/badge/Works_on-Web_%26_Phone-0F6B5E?style=for-the-badge)](https://hurf-504563075570.europe-west1.run.app)
[![Built for](https://img.shields.io/badge/Built_for-DevFest_Pakistan_Buildathon_2026-0F6B5E?style=for-the-badge)](#-about-the-buildathon)
[![Deployed on](https://img.shields.io/badge/Deployed_on-Google_Cloud_Run-4285F4?style=for-the-badge&logo=googlecloud&logoColor=white)](https://hurf-504563075570.europe-west1.run.app)

<br/>

<!-- Add your best screenshot or a GIF here -->
<img src="docs/screenshots/hero.png" alt="Hurf app preview" width="280"/>

</div>

---

## 🩺 The Problem

Anyone who has held a doctor's prescription knows the feeling: a scribble of shorthand, unfamiliar brand names, and a dosing pattern like `1+0+1` that you're expected to just *understand*. In Pakistan and across South Asia, handwritten prescriptions are still the norm, and many patients leave the clinic unsure what they've been given, when to take it, or what to watch out for.

## ✨ The Solution

**Hurf** (حرف, "letter / character") reads a handwritten prescription from a photo and explains it in plain language, in **English and Urdu**, so patients and families can actually understand what they've been prescribed.

> ⚠️ **Hurf explains only.** It never diagnoses, prescribes, or replaces your doctor or pharmacist. Every result is labelled with its confidence and a reminder to confirm with a professional.

---

## 🚀 Features

| | Feature | What it does |
|---|---|---|
| 📸 | **Photo in, understanding out** | Take a photo or pick one from your gallery. No typing needed. |
| 📱💻 | **Web and phone** | A responsive web app that works in any modern browser, on your phone or your computer. No install needed. |
| 🔍 | **Handwriting reading** | Extracts medicine names, strengths, dosing patterns and durations from messy handwriting. |
| ✍️ | **Human-in-the-loop confirmation** | Review everything Hurf read *before* it explains. Edit a misread name, remove a wrong entry, or add a missed medicine. |
| 🚫 | **Crossed-out detection** | Struck-through medicines are flagged and excluded, not silently explained. |
| 🕐 | **Dosing decoded** | Turns patterns like `1+0+1` into "1 tablet in the morning and 1 at night". |
| 🏷️ | **Honest uncertainty** | Active ingredients are shown as *"Likely"*, with a prompt to confirm on the box. |
| ⚠️ | **Missing info warnings** | If strength or duration isn't written, Hurf says so and tells you to ask your doctor or pharmacist. |
| 📝 | **Other instructions** | Picks up notes and advised tests written beside the medicines, such as a stool test or a gap between courses. |
| 🌐 | **English ↔ اردو** | One-tap language toggle with full Urdu (RTL) explanations. |
| 📋 | **Copy medicine names** | Quickly copy the list to take to a pharmacy or search later. |
| 🔁 | **Resilient** | Shows "busy, trying again" messages, retries automatically, and falls back to a backup model when one is busy or out of quota. |

---

## 📱 How It Works

```
 📷 Capture  →  🔍 Read  →  ✅ Confirm  →  💬 Explain  →  🌐 Choose language
 photo of Rx    AI extracts   you review    plain-language   English or اردو
                medicines     & edit        explanation
```

1. **Capture**: On your phone, take a photo of the prescription or pick one from your gallery. On a computer, upload an image file.
2. **Read**: Gemini reads the handwriting line by line and lists every medicine it found, including strength, dosing and duration where written. Anything unclear or crossed out is flagged.
3. **Confirm**: You check the list. Fix a name, remove a mistake, or add anything missed. Edited items are marked *"Edited by you"*.
4. **Explain**: For each medicine you get the likely active ingredient, dosing in plain words, what it's generally used for, and common cautions.
5. **Switch language**: Flip between English and Urdu at any time.

---

## 🤖 How Hurf Uses Agents

Hurf is built around Gemini doing the real work at each step:

- **Reading agent.** A Gemini vision step reads the photo, decides which lines are clear, uncertain, or crossed out, and returns structured results (name, strength, dosing, duration, status) for the app to display.
- **Explaining agent.** A second Gemini step takes the list *you confirmed* and writes the bilingual explanations: likely active ingredient, dosing in plain words, general use, and cautions.
- **Human in the loop.** The agent reports what it sees and flags what it is unsure about. The person confirms before anything is explained.
- **Grounding off on purpose.** Google Search grounding is turned off during reading, so the agent reports what is written and never silently rewrites a medicine name into a more familiar one.
- **Reliability layer.** The server retries when a model is busy, switches to a backup model when one is unavailable or out of quota, and shows the user what is happening.

---

## 🖼️ Screenshots

*Captured on a phone; the same layout works in a desktop browser.*

<div align="center">

| Home | Reading | Confirm |
|:---:|:---:|:---:|
| <img src="docs/screenshots/01-home.png" width="220"/> | <img src="docs/screenshots/02-reading.png" width="220"/> | <img src="docs/screenshots/03-confirm.png" width="220"/> |
| Take a photo or choose from gallery | AI reads the handwriting | Review, edit, remove or add medicines |

| Edit | Explanation (EN) | Explanation (اردو) |
|:---:|:---:|:---:|
| <img src="docs/screenshots/04-edit.png" width="220"/> | <img src="docs/screenshots/05-explanation-en.png" width="220"/> | <img src="docs/screenshots/06-explanation-ur.png" width="220"/> |
| Fix a misread name or dose | Ingredient, dosing, uses, cautions | Full Urdu, right-to-left |

</div>

---

## 🛡️ Safety by Design

Health tools need to be careful, so Hurf is built around a few principles:

- **Explain, never advise.** No diagnosis, no dose recommendations, no "you should take X".
- **Show uncertainty.** Ingredients are "likely", never stated as certain, always with *confirm on box*.
- **Flag the gaps.** Missing strength or duration triggers a visible warning on that medicine.
- **You stay in control.** Nothing is explained until you've confirmed what was read.
- **Persistent disclaimer.** *"Hurf explains only. Confirm everything with your doctor or pharmacist."* is pinned on every result screen.

---

## 🧰 Tech Stack

| Layer | Technology |
|---|---|
| Backend | Node.js + Express |
| AI | Google Gemini: Gemini 4 Hydrogen as the main model, Gemini 3.6 Flash as backup (reads the handwriting and writes the explanations) |
| Development | Google Antigravity (AI-assisted coding) |
| Build & deploy | Google Cloud Build → Google Cloud Run (`europe-west1`) |

---

## 🏃 Run It Locally

```bash
# 1. Clone
git clone https://github.com/AnoodShahwar/Hurf.git
cd Hurf

# 2. Install dependencies
npm install
```

3. Create a file named `.env` in the project folder containing one line (use your own Gemini API key, and never commit this file):

```
GEMINI_API_KEY=your_key_here
```

```bash
# 4. Start
npm start
```

Then open **http://localhost:3000**.

---

## 🏆 About the Buildathon

Hurf was built for the **DevFest Pakistan 2026 Buildathon** by Google Developer Group Live Pakistan, and it's fully **vibecoded**: built end-to-end with AI assistance, using **Google Antigravity** as a development tool. It is deployed on Google Cloud (Cloud Run and Cloud Build) under the buildathon's credit billing account, and the Gemini API usage is covered by the same Google Cloud credits. 💚

---

## 🚧 Known Limitations

- **Handwriting reads can be wrong.** That's why Hurf asks you to confirm and edit everything before it explains.
- **Explains only.** Hurf does not replace a doctor or pharmacist.
- **Usage limits.** The live demo runs on a limited Gemini quota, so under heavy traffic it may show a "busy" or daily-limit message. Hurf retries automatically and falls back to a backup model.
- **Urdu is AI-generated** and has not been professionally reviewed.
- **No data is stored.** Prescription photos are sent for processing only; Hurf does not keep a history.

## 🗺️ Next Steps

- [ ] Sign-in and saved prescription history (Firestore)
- [ ] Verification step: check each read medicine name against a list of known Pakistani brands and generics, and flag mismatches before asking the user to confirm
- [ ] Translate the "Likely active ingredient" line in Urdu mode
- [ ] Professional review of the Urdu explanations

---

## ⚕️ Disclaimer

Hurf is an educational tool and **not a medical device**. It may misread handwriting or misidentify a brand. Its output is not medical advice. Always confirm medicines, doses and durations with your doctor or pharmacist before taking anything.

---

<div align="center">

Made with 💚 by [**@AnoodShahwar**](https://github.com/AnoodShahwar)

*If Hurf helped you read a scribble, drop a ⭐ on the repo!*

</div>
