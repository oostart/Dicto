import argparse
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from faster_whisper import WhisperModel


def parse_args():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    parser.add_argument("--model-dir", required=True)
    parser.add_argument("--port", required=True, type=int)
    parser.add_argument("--token", required=True)
    return parser.parse_args()


args = parse_args()
print(f"STATUS Loading {args.model}", flush=True)
model = WhisperModel(
    args.model,
    device="cpu",
    compute_type="int8",
    download_root=args.model_dir,
    cpu_threads=max(1, min(4, os.cpu_count() or 1)),
)


class WhisperHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/transcribe" or self.headers.get("Authorization") != f"Bearer {args.token}":
            self.send_json(403, {"error": "Forbidden"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(length))
            audio_path = Path(payload["audio_path"])
            if not audio_path.is_file():
                self.send_json(404, {"error": "Audio file not found"})
                return
            segments, _ = model.transcribe(
                str(audio_path),
                language="en",
                beam_size=5,
                vad_filter=True,
            )
            result = [
                {
                    "start": round(segment.start, 3),
                    "end": round(segment.end, 3),
                    "text": segment.text.strip(),
                }
                for segment in segments
                if segment.text.strip()
            ]
            self.send_json(200, {"segments": result})
        except Exception as error:
            self.send_json(500, {"error": str(error)})

    def send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        return


server = HTTPServer(("127.0.0.1", args.port), WhisperHandler)
print("LOCAL_WHISPER_READY", flush=True)
try:
    server.serve_forever()
except KeyboardInterrupt:
    pass
finally:
    server.server_close()
