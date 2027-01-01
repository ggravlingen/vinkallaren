"""Inställningar från /data/options.json."""
import json
from dataclasses import dataclass, field
from pathlib import Path

MODEL = "eu.anthropic.claude-sonnet-5-5"
REGION = "eu-north-1"


@dataclass
class Settings:
    data: Path
    api_key: str = field(default="", repr=False)
    region: str = REGION
    model: str = MODEL


def load(options_file="/data/options.json", data="/data") -> Settings:
    with open(options_file, encoding="utf-8") as f:
        o = json.load(f)
    return Settings(
        data=Path(data),
        api_key=(o.get("bedrock_api_key") or "").strip(),
        region=(o.get("aws_region") or "").strip() or REGION,
        model=(o.get("model") or "").strip() or MODEL,
    )
