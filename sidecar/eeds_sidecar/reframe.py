"""Vertical reframing.

Uses MediaPipe face detection (Apache-2.0) when installed. Otherwise returns
no crop X so the exporter centers the 9:16 window. ClipsAI resize is not
required because it needs a Hugging Face token for pyannote.
"""

from __future__ import annotations


def estimate_crop_x(media_path: str, start: float, end: float, width: int, height: int) -> dict:
    crop_w = int(round(height * 9 / 16))
    center = max(0, (width - crop_w) // 2)
    try:
        import cv2
        import mediapipe as mp
    except Exception:
        return {"cropX": center, "engine": "center"}

    capture = cv2.VideoCapture(media_path)
    if not capture.isOpened():
        return {"cropX": center, "engine": "center"}
    fps = capture.get(cv2.CAP_PROP_FPS) or 30
    detector = mp.solutions.face_detection.FaceDetection(model_selection=0, min_detection_confidence=0.5)
    xs: list[float] = []
    t = start
    while t <= end:
        capture.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
        ok, frame = capture.read()
        if not ok:
            break
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        result = detector.process(rgb)
        if result.detections:
            box = result.detections[0].location_data.relative_bounding_box
            face_cx = (box.xmin + box.width / 2) * width
            xs.append(face_cx)
        t += max(0.5, 8 / fps)
    capture.release()
    detector.close()
    if not xs:
        return {"cropX": center, "engine": "mediapipe-no-face"}
    xs.sort()
    face = xs[len(xs) // 2]
    crop_x = int(round(face - crop_w / 2))
    crop_x = max(0, min(width - crop_w, crop_x))
    return {"cropX": crop_x, "engine": "mediapipe"}
