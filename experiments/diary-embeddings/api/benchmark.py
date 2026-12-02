"""CPU retrieval benchmark for fixed synthetic diary entries and topics."""
import json
import os
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from threading import Lock
from time import perf_counter


MODEL_DIR = Path(__file__).resolve().parent / "model"
RECORDS = (
    ("reminders_note", "Договорились, что он заберёт заказ, а я весь день проверяла, не забыл ли он."),
    ("reminders_topic", "Домашние дела. После просьб всё равно приходится следить за сроками и напоминать."),
    ("design_note", "Я переделала композицию эскиза и объяснила выбор жюри, но мне кажется, это мог сделать любой."),
    ("design_topic", "Обесцениваю свои успехи. Трудно признать собственный вклад после защиты работы."),
    ("feedback_note", "Собиралась показать один экран коллеге наедине. Она заболела, личная встреча отменилась."),
    ("feedback_topic", "Страх публичной оценки макета. Пробую сначала попросить обратную связь у одного человека."),
    ("purchase_note", "Заказ приехал повреждённым. Магазин согласился вернуть деньги в течение пяти дней."),
    ("birthday_note", "Подарила сестре набор для украшений. Она сделала первые серьги в тот же вечер."),
    ("sleep_note", "На этой неделе просыпалась несколько раз за ночь и к утру чувствовала усталость."),
    ("conflict_note", "Муж резко ответил за ужином, и мы разошлись по комнатам. Утром я предложила поговорить."),
)
QUERIES = (
    ("Держу всё в голове за двоих, даже после того, как мне пообещали помочь.", "reminders"),
    ("Не получается порадоваться за себя, кажется, на моём месте справился бы каждый.", "design"),
    ("Хочу вернуться к пробе перед общим разбором. Мы собирались обсудить мою работу с глазу на глаз.", "feedback"),
    ("После ссоры за столом хочется снова нормально поговорить с партнёром.", "conflict"),
)


def ms(since):
    return round((perf_counter() - since) * 1000, 1)


class Encoder:
    def __init__(self):
        import numpy as np
        import onnxruntime as ort
        from tokenizers import Tokenizer

        self.np = np
        self.tokenizer = Tokenizer.from_file(str(MODEL_DIR / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=512)
        self.tokenizer.enable_padding(pad_id=1, pad_token="<pad>")
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        self.session = ort.InferenceSession(
            str(MODEL_DIR / "model_int8.onnx"),
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )
        self.input_names = [field.name for field in self.session.get_inputs()]

    def encode(self, texts, prefix):
        encodings = self.tokenizer.encode_batch([prefix + ": " + text for text in texts])
        mask = self.np.array([item.attention_mask for item in encodings], dtype=self.np.int64)
        arrays = {
            "input_ids": self.np.array([item.ids for item in encodings], dtype=self.np.int64),
            "attention_mask": mask,
            "token_type_ids": self.np.array([item.type_ids for item in encodings], dtype=self.np.int64),
        }
        inputs = {name: arrays[name] for name in self.input_names}
        (hidden,) = self.session.run(["last_hidden_state"], inputs)
        pooled = (hidden * mask[:, :, None]).sum(axis=1) / mask.sum(axis=1, keepdims=True)
        return pooled / self.np.linalg.norm(pooled, axis=1, keepdims=True)


state = None
state_lock = Lock()


def benchmark():
    global state
    start = perf_counter()
    model_init_ms = index_ms = None
    with state_lock:
        if state is None:
            phase = perf_counter()
            encoder = Encoder()
            model_init_ms = ms(phase)
            phase = perf_counter()
            index = encoder.encode([body for _, body in RECORDS], "passage")
            index_ms = ms(phase)
            state = (encoder, index)
        encoder, index = state
    results = []
    for query, expected in QUERIES:
        phase = perf_counter()
        scores = index @ encoder.encode([query], "query")[0]
        top = [
            {"id": RECORDS[i][0], "score": round(float(scores[i]), 4)}
            for i in (-scores).argsort()[:3]
        ]
        results.append({
            "query": query, "expected": expected,
            "ms": ms(phase), "top": top,
            "first_matches": top[0]["id"].startswith(expected + "_"),
        })
    return {
        "model": "multilingual-e5-small (INT8)", "providers": encoder.session.get_providers(),
        "region": os.environ.get("VERCEL_REGION"), "cold": model_init_ms is not None,
        "model_init_ms": model_init_ms, "index_ms": index_ms,
        "dimensions": int(index.shape[1]), "indexed_records": len(RECORDS),
        "total_ms": ms(start), "results": results,
    }


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            body = benchmark()
            status = 200
        except Exception as error:
            print(f"diary_embeddings_benchmark_error: {error}", flush=True)
            body = {"error": "benchmark_failed"}
            status = 500
        encoded = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(encoded)))
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("X-Robots-Tag", "noindex")
        self.end_headers()
        self.wfile.write(encoded)


if __name__ == "__main__":
    print(json.dumps(benchmark(), ensure_ascii=False))
