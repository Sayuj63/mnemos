"""Thin Groq wrapper with rate-limit backoff and robust JSON parsing."""

import json
import re
import time

from groq import APIStatusError, BadRequestError, Groq, RateLimitError

from . import config

_client: Groq | None = None


def client() -> Groq:
    global _client
    if _client is None:
        _client = Groq(api_key=config.groq_key())
    return _client


def chat(messages, model=None, temperature=0.3, max_tokens=2048, json_mode=False, effort="low") -> str:
    model = model or config.MAIN_MODEL
    kwargs = dict(model=model, messages=messages, temperature=temperature, max_completion_tokens=max_tokens)
    if model.startswith("openai/gpt-oss"):
        kwargs["reasoning_effort"] = effort
    if json_mode:
        kwargs["response_format"] = {"type": "json_object"}
    for attempt in range(7):
        try:
            response = client().chat.completions.create(**kwargs)
            return response.choices[0].message.content or ""
        except RateLimitError as err:
            retry_after = err.response.headers.get("retry-after") if err.response is not None else None
            time.sleep(min(float(retry_after or 2 ** attempt), 30))
        except BadRequestError:
            if not json_mode:
                raise
            # JSON validation failed on the provider side: retry once as plain text.
            kwargs.pop("response_format", None)
            json_mode = False
        except APIStatusError as err:
            if err.status_code < 500 or attempt == 6:
                raise
            time.sleep(2 ** attempt)
    raise RuntimeError("Groq kept rate-limiting; try again in a minute.")


def _parse(text: str) -> dict:
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", text, re.S)
        if match:
            try:
                return json.loads(match.group(0))
            except json.JSONDecodeError:
                pass
    return {}


def chat_json(messages, model=None, max_tokens=4096, **kwargs) -> dict:
    """Reasoning models can spend most of the budget thinking and truncate the JSON;
    if the result is empty/unparseable, retry once with less reasoning."""
    model = model or config.FAST_MODEL
    result = _parse(chat(messages, model=model, json_mode=True, max_tokens=max_tokens, **kwargs))
    if not result:
        kwargs["effort"] = "low"
        result = _parse(chat(messages, model=model, json_mode=True, max_tokens=max_tokens, **kwargs))
    return result


def guard_score(text: str) -> float:
    """Llama Prompt Guard 2 returns the probability that text is a prompt injection / jailbreak."""
    try:
        response = client().chat.completions.create(
            model=config.GUARD_MODEL, messages=[{"role": "user", "content": text[:2000]}]
        )
        return float((response.choices[0].message.content or "0").strip())
    except Exception:
        return -1.0
