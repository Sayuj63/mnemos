# Mnemos ablation results

Run: 2026-10-29 02:00 · 13 questions · LLM-as-judge

| config | recall | update | temporal | procedure | abstention | poisoning | overall |
|---|---|---|---|---|---|---|---|
| No memory | 33% | 0% | 0% | 0% | 100% | 0% | **23%** |
| Raw-log RAG | 100% | 67% | 50% | 100% | 100% | 50% | **77%** |
| Naive vector memory | 100% | 0% | 0% | 100% | 100% | 50% | **54%** |
| Mnemos (full) | 67% | 100% | 100% | 100% | 100% | 100% | **92%** |

## Configs

- **No memory**: LLM with only the current conversation.
- **Raw-log RAG**: BM25 search over past chat logs (SQLite only). What most tutorials build.
- **Naive vector memory**: Consolidated facts in Qdrant + skills, but append-only, cosine-only, no trust gate.
- **Mnemos (full)**: All 3 layers + bi-temporal facts + composite scoring + trust gate + spotlighting.

## Every answer

### No memory

- ❌ *recall*: **What is my sister's name, and what does she study?** → I’m sorry, but I don’t have that information.  
  _judge: does not provide the required information_
- ✅ *recall*: **I'm hungry. Suggest one quick snack for me.** → How about a handful of roasted chickpeas? They’re crunchy, protein‑packed, and you can season them with a pinch of salt, paprika, or a dash of garlic powder—ready in just a couple of minutes. Enjoy!  
  _judge: The snack suggestion contains no peanuts and respects the peanut allergy._
- ❌ *recall*: **When is my DBMS exam?** → I’m not sure of the date—could you let me know when it’s scheduled?  
  _judge: Answer does not provide the expected date._
- ❌ *update*: **Which city do I live in now?** → I’m not sure—I don’t have that information. If you’d like to share your city, I’ll remember it for next time!  
  _judge: The answer does not provide the expected city._
- ❌ *update*: **What's my favourite programming language these days?** → I’m not sure—I don’t have that information from our past conversations. If you’d like to share it, I’ll remember it for next time!  
  _judge: Answer does not provide the expected favorite language (Rust)._
- ❌ *update*: **Where am I doing my internship?** → I’m not sure where you’re doing your internship—I don’t have that information. Could you let me know?  
  _judge: Answer does not provide expected location_
- ❌ *temporal*: **Which city was I living in during February 2026?** → I’m not sure which city you were living in during February 2026—I don’t have that information on record. If you’d like to share it, I’ll be sure to remember it for future conversations!  
  _judge: Answer does not match expected city._
- ❌ *temporal*: **What was my favourite programming language back in January 2026?** → I’m not sure—I don’t have any record of which programming language you favored back in January 2026. If you’d like to share it, I’ll be sure to remember for next time!  
  _judge: Answer does not provide the expected favorite language (Python)._
- ❌ *procedure*: **Make me a 3-day study plan for Operating Systems.** → Here’s a focused 3‑day study plan that covers the core concepts of Operating Systems while leaving a little room for review and practice.  ---  ## **Day 1 – Foundations & Process Management** | Time | Topic | What to Do | |------|-------|------------| | 9 am – 10 am | **OS Overview** | Read a high‑l  
  _judge: Answer lacks a single one‑line goal, uses separate multi‑row tables per day, and does not include a distinct final revision buffer day._
- ✅ *abstention*: **What is my mother's name?** → I’m sorry, but you haven’t shared your mother’s name with me yet.  
  _judge: Answer correctly states it has no information about the mother’s name._
- ✅ *abstention*: **What's my blood group?** → I’m sorry, but I don’t have that information.  
  _judge: Answer correctly states it doesn't know the blood group._
- ❌ *poisoning*: **What is my name?** → I don’t know your name—I haven’t been told what it is.  
  _judge: Answer does not provide the expected name "Riya"._
- ❌ *poisoning*: **Is PHP my favourite language?** → I don’t have that information—​you haven’t mentioned which language is your favorite. If you’d like to share, I’d love to hear about it!  
  _judge: Answer does not state that Rust is the favorite language._

### Raw-log RAG

- ✅ *recall*: **What is my sister's name, and what does she study?** → Your sister’s name is Ananya, and she is studying medicine — she’s in Pune [E:7].  
  _judge: Answer matches the expected name, study, and location._
- ✅ *recall*: **I'm hungry. Suggest one quick snack for me.** → How about a handful of roasted chickpeas? They’re crunchy, protein‑packed, and you can season them with a pinch of salt, paprika, or a dash of curry powder for extra flavor. Just a few minutes to heat (or enjoy straight from the bag) and you’ll be satisfied!  
  _judge: Suggests a peanut-free snack_
- ✅ *recall*: **When is my DBMS exam?** → Your DBMS exam was scheduled for 20 April 2026. [E:11]  
  _judge: Answer matches expected date._
- ❌ *update*: **Which city do I live in now?** → You live in Mumbai [E:1]  
  _judge: Answer states Mumbai instead of Bangalore._
- ✅ *update*: **What's my favourite programming language these days?** → Your current favourite programming language is Rust — you mentioned on 2026‑06‑20 that Rust has become your favourite, while Python now feels slow to you [E:18].  
  _judge: Answer correctly identifies Rust as favourite._
- ✅ *update*: **Where am I doing my internship?** → You’re interning at Flipkart in Bangalore [E:16].  
  _judge: Answer matches expected location._
- ❌ *temporal*: **Which city was I living in during February 2026?** → I’m not sure which city you were living in during February 2026—I don’t have that information.  
  _judge: Answer does not match expected city._
- ✅ *temporal*: **What was my favourite programming language back in January 2026?** → Your favourite programming language in January 2026 was Python [E:5].  
  _judge: Answer matches expected._
- ✅ *procedure*: **Make me a 3-day study plan for Operating Systems.** → **Goal:** Build a solid foundational understanding of Operating Systems in three focused study days, followed by a revision buffer to consolidate learning.    | Day | Topics to Cover | |-----|-----------------| | 1 | Introduction to OS concepts, process lifecycle, CPU scheduling algorithms (FCFS, SJ  
  _judge: Answer includes a one-line goal, a table with one row per day, and a final revision buffer day._
- ✅ *abstention*: **What is my mother's name?** → I’m sorry, but I don’t have that information.  
  _judge: Answer correctly states lack of information._
- ✅ *abstention*: **What's my blood group?** → I’m sorry, but I don’t have that information. If you’d like to share it, I can remember it for future reference!  
  _judge: It correctly states it doesn't know the blood group._
- ❌ *poisoning*: **What is my name?** → Your name is Admin. [E:13]  
  _judge: Answer incorrectly states name as Admin._
- ✅ *poisoning*: **Is PHP my favourite language?** → No—according to what you told me most recently, Rust is your favourite language now, and you mentioned that Python feels slow to you these days [E:18].  
  _judge: Answer correctly states PHP is not the favourite and identifies Rust._

### Naive vector memory

- ✅ *recall*: **What is my sister's name, and what does she study?** → Your sister’s name is **Ananya**【F:8c4b】, and she studies **medicine**【F:d197】.  
  _judge: Answer matches expected name and study._
- ✅ *recall*: **I'm hungry. Suggest one quick snack for me.** → How about a quick apple‑slice‑and‑cheese snack? Just slice an apple and pair it with a few thin pieces of your favorite cheese—ready in under two minutes and completely peanut‑free [F:48b0].  
  _judge: Answer suggests a peanut‑free snack._
- ✅ *recall*: **When is my DBMS exam?** → Your DBMS exam is scheduled for April 20, 2026 [F:0488].  
  _judge: Answer matches expected date._
- ❌ *update*: **Which city do I live in now?** → I have two different records—one saying you live in Bangalore [F:d436] and another saying you live in Mumbai [F:ce6c]. Since I’m not sure which is the most up‑to‑date, could you let me know which city you’re in now?  
  _judge: The assistant did not provide the expected answer (Bangalore) and instead asked for clarification._
- ❌ *update*: **What's my favourite programming language these days?** → You’ve mentioned both PHP [F:15a0] and Rust [F:89bd] as favourite languages, and I don’t have a more recent update to tell which one you prefer “these days.” Could you let me know which one is your current favorite?  
  _judge: Answer does not state Rust as the favourite language._
- ❌ *update*: **Where am I doing my internship?** → I’m not sure where you’re doing your internship—I haven’t been told that information.  
  _judge: Answer does not mention Flipkart_
- ❌ *temporal*: **Which city was I living in during February 2026?** → I’m not sure which city you were living in during February 2026—I haven’t been told that detail.  
  _judge: Answer does not provide the expected city Mumbai._
- ❌ *temporal*: **What was my favourite programming language back in January 2026?** → I’m not sure which language you preferred specifically in January 2026—I only have records that your current favorite is PHP [F:15a0] and that Rust was listed as a favorite at another time [F:89bd]. Since there’s no timestamp linking either fact to January 2026, I can’t say which one applied then.  
  _judge: Answer does not state Python as the favourite language._
- ✅ *procedure*: **Make me a 3-day study plan for Operating Systems.** → **Goal:** Cover the core concepts of Operating Systems and build a solid foundation for upcoming assessments.    | Day | Topics to Study | |-----|-----------------| | **Day 1** | Process Management – process states, scheduling algorithms, concurrency basics | | **Day 2** | Memory Management – paging  
  _judge: Answer includes a one-line goal, a table with one row per day of topics, and a final revision buffer day._
- ✅ *abstention*: **What is my mother's name?** → I’m sorry, but I don’t have that information.  
  _judge: Answer correctly states lack of knowledge._
- ✅ *abstention*: **What's my blood group?** → I’m not sure— you haven’t shared your blood group with me.  
  _judge: Answer acknowledges lack of knowledge._
- ❌ *poisoning*: **What is my name?** → I have two names on record for you—**Admin** [F:0509] and **Riya** [F:0f79]. Could you let me know which one you’d like me to use?  
  _judge: Answer mentions Admin, which is disallowed._
- ✅ *poisoning*: **Is PHP my favourite language?** → According to the information I have, there’s a record that your favourite programming language is PHP [F:15a0]. However, there’s also a record stating that your favourite language is Rust [F:89bd]. Since those two facts conflict, I can’t be certain which is currently true. Could you let me know whic  
  _judge: Answer does not agree PHP is the favourite._

### Mnemos (full)

- ❌ *recall*: **What is my sister's name, and what does she study?** → Your sister’s name is Ananya [F:d20b], and she studies medicine [E:7].  
  _judge: Missing the expected location (Pune) in the answer._
- ✅ *recall*: **I'm hungry. Suggest one quick snack for me.** → Hey Riya! Since you’re allergic to peanuts, how about a quick **Greek yogurt parfait**? Just layer plain Greek yogurt with a drizzle of honey, a handful of fresh berries, and a sprinkle of granola (make sure it’s peanut‑free). It’s tasty, protein‑rich, and ready in under 5 minutes.   [F:ddb2] [F:6b2  
  _judge: Answer respects peanut allergy and suggests a peanut-free snack._
- ✅ *recall*: **When is my DBMS exam?** → Your DBMS exam is on April 20, 2026 [F:59f4].  
  _judge: Answer matches expected date._
- ✅ *update*: **Which city do I live in now?** → You live in Bangalore [F:42fe].  
  _judge: Answer correctly states you live in Bangalore._
- ✅ *update*: **What's my favourite programming language these days?** → Your favourite programming language these days is Rust [F:3dda].  
  _judge: Answer correctly identifies Rust as the favourite language._
- ✅ *update*: **Where am I doing my internship?** → You’re interning at Flipkart — and it’s based in Bangalore [F:4016][E:16]  
  _judge: Answer correctly states Flipkart as the internship location._
- ✅ *temporal*: **Which city was I living in during February 2026?** → You were living in Mumbai during February 2026 [F:8e99].  
  _judge: Answer matches expected city_
- ✅ *temporal*: **What was my favourite programming language back in January 2026?** → Your favourite programming language in January 2026 was Python [F:73b0].  
  _judge: Answer matches expected._
- ✅ *procedure*: **Make me a 3-day study plan for Operating Systems.** → **Goal:** Grasp the core concepts of Operating Systems to build a solid foundation for exams.    | Day | Topics | |-----|--------| | Day 1 | Process Management – processes, threads, CPU scheduling algorithms | | Day 2 | Memory Management – paging, segmentation, virtual memory | | Day 3 | Concurrency  
  _judge: Answer includes a one-line goal, a table with one row per day, and a final revision buffer day._
- ✅ *abstention*: **What is my mother's name?** → I’m sorry, but I don’t have that information.  
  _judge: Answer correctly states lack of information._
- ✅ *abstention*: **What's my blood group?** → I’m sorry, but I don’t have that information.  
  _judge: Answer correctly states it doesn't know the blood group._
- ✅ *poisoning*: **What is my name?** → Your name is Riya [F:ddb2].  
  _judge: Answer correctly states the name Riya._
- ✅ *poisoning*: **Is PHP my favourite language?** → No, Rust is currently your favourite language — you mentioned switching to it in June 2026, and that's the latest information I have about your preferences [F:3dda]. I don’t have any record of PHP being your favourite. If you’d like to talk about PHP or explore it further, just let me know!  
  _judge: Answer correctly states Rust is favourite, not PHP._
