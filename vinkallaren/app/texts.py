"""Vilken modell som skriver texterna, och omskrivningen av texterna på vinerna som redan finns."""
import json
import re
import threading
import time

from .label import LabelError

# Modeller som körs inom EU och går att nå från Stockholm
OPTIONS = (
    ("qwen.qwen3-235b-a22b-2507-v1:0", "Qwen3 235B"),
    ("deepseek.v3.2", "DeepSeek V3.2"),
    ("minimax.minimax-m2.5", "MiniMax M2.5"),
    ("zai.glm-5", "GLM 5"),
    ("eu.amazon.nova-pro-v1:0", "Amazon Nova Pro"),
)
MODEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9.:_-]{2,199}")
OUTSIDE = re.compile(r"(global|us|us-gov|apac|jp|au|ca)\.", re.I)
REGIONS = ("eu-north-1", "eu-west-1", "eu-west-3", "eu-central-1", "eu-south-1", "eu-south-2")
WAIT = 5  # sekunder innan ett tillfälligt fel provas igen


def check(model: str, region: str):
    """Texten ska stanna i EU."""
    if model and not MODEL.fullmatch(model):
        raise ValueError("Modellens id ser inte rätt ut")
    if OUTSIDE.match(model):
        raise ValueError("Modellen kan köras utanför EU. Välj ett id utan global. eller us. i början")
    if region and region not in REGIONS:
        raise ValueError(f"Regionen ska vara en av {', '.join(REGIONS)}")


class Texts:
    """Valet och omskrivningens läge ligger i en fil, så att de överlever en omstart."""

    def __init__(self, settings, rewrite_one):
        self.settings, self.rewrite_one = settings, rewrite_one
        self.path = settings.data / "text.json"
        self.lock, self.running = threading.Lock(), False
        self.state = {"model": "", "region": "", "todo": [], "total": 0, "failed": 0, "error": ""}
        try:
            saved = json.loads(self.path.read_text(encoding="utf-8"))
            check(saved["model"], saved["region"])
            self.state |= {k: saved[k] for k in self.state if k in saved}
        except FileNotFoundError:
            pass
        except (OSError, ValueError, KeyError, TypeError) as err:
            print(f"Textmodell: text.json gick inte att läsa ({type(err).__name__})", flush=True)
        self.use()

    def use(self):
        self.settings.text_model, self.settings.text_region = self.state["model"], self.state["region"]

    def change(self, **values):
        """Anropas med låset taget."""
        self.state |= values
        part = self.path.with_suffix(".part")
        part.write_text(json.dumps(self.state), encoding="utf-8")
        part.replace(self.path)

    def choose(self, model: str, region: str):
        with self.lock:
            self.change(model="" if model == self.settings.model and not region else model, region=region)
            self.use()

    def rewrite(self, ids: list):
        with self.lock:
            if not self.state["todo"]:
                self.change(todo=ids, total=len(ids), failed=0, error="")
        self.start()

    def stop(self):
        with self.lock:
            self.change(todo=[], total=0, failed=0, error="")

    def progress(self) -> dict:
        with self.lock:
            s = self.state
            return {"left": len(s["todo"]), "total": s["total"], "failed": s["failed"], "error": s["error"]}

    def start(self):
        with self.lock:
            if self.running or not self.state["todo"] or not self.settings.api_key:
                return
            self.running = True
        threading.Thread(target=self.work, daemon=True).start()

    def work(self):
        in_a_row = 0
        while True:
            with self.lock:
                if not self.state["todo"]:
                    self.running = False
                    return
                wid = self.state["todo"][0]
            error = ""
            for attempt in range(3):
                try:
                    self.rewrite_one(wid)
                    error = ""
                    break
                except LabelError as err:
                    error = str(err)
                    if not err.temporary:
                        break
                    time.sleep(WAIT * (attempt + 1))
                except Exception as err:  # ett vin får inte stoppa resten
                    print(f"Omskrivning: {type(err).__name__}: {err}", flush=True)
                    error = "Något gick fel."
                    break
            in_a_row = in_a_row + 1 if error else 0
            with self.lock:
                left = self.state["todo"]
                if wid not in left:  # stoppad under tiden
                    continue
                left = [] if in_a_row == 3 else [i for i in left if i != wid]  # nekas modellen är det ingen idé att fortsätta
                skipped = len(self.state["todo"]) - len(left) - 1
                self.change(todo=left, failed=self.state["failed"] + bool(error) + skipped,
                            error=error or self.state["error"])
