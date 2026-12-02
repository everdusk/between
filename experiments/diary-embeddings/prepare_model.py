"""Verify and install immutable public model assets during the build."""
from hashlib import file_digest
from pathlib import Path
from shutil import copyfileobj
from urllib.request import urlopen


MODEL_DIR = Path(__file__).resolve().parent / "api" / "model"
SOURCE = "https://huggingface.co/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78/"
WEIGHTS_SHA256 = "4d24e2bc01a447951524466ef533e52944bf48509e6552810bcee1a2711cb02c"


def install(asset, sha256=None):
    dest = MODEL_DIR / Path(asset).name
    temporary = dest.with_suffix(".download")
    try:
        with urlopen(SOURCE + asset, timeout=40) as response, temporary.open("wb") as target:
            copyfileobj(response, target, length=1024 * 1024)
        if sha256:
            with temporary.open("rb") as file:
                if file_digest(file, "sha256").hexdigest() != sha256:
                    raise ValueError(f"Unexpected checksum for {asset}")
        temporary.replace(dest)
        print(f"Bundled {dest.name}: {dest.stat().st_size} bytes", flush=True)
    finally:
        temporary.unlink(missing_ok=True)


if __name__ == "__main__":
    MODEL_DIR.mkdir(exist_ok=True)
    install("tokenizer.json")
    install("onnx/model_int8.onnx", WEIGHTS_SHA256)
