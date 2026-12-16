"""Fit a JP cut-in's skin lighting from registered gameplay and linear face-response samples.

Each calibration sample uses ref-N.png (gameplay), N-0.png (normal render), and
N-2.png (the identical render with the face shader RGB set to zero). The schedule
selects training frames per light interval. Keep the validation frames out of it.
"""

import argparse
import json
from pathlib import Path

import cv2
import numpy as np


def rgb(path):
    pixels = cv2.imread(str(path))
    if pixels is None:
        raise FileNotFoundError(path)
    return cv2.cvtColor(pixels, cv2.COLOR_BGR2RGB)


def linear(pixels):
    x = pixels.astype(np.float64) / 255
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)


def face_region(image, dark):
    change = abs(image.astype(float) - dark)
    coverage = (change.max(axis=2) > 42).astype(np.uint8)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(coverage)
    if count < 2 or stats[1:, -1].max() < 240:
        raise ValueError("No isolated face in the response sample")
    return (labels == 1 + np.argmax(stats[1:, -1])).astype(np.uint8)


def register(reference, output, mask):
    detector = cv2.SIFT_create(2300, contrastThreshold=0.009)
    search = cv2.dilate(mask, np.ones((83, 83), np.uint8)) * 255
    gray = cv2.cvtColor(output, cv2.COLOR_RGB2GRAY)
    keypoints, descriptors = detector.detectAndCompute(gray, search)
    ref_points, ref_desc = detector.detectAndCompute(
        cv2.cvtColor(reference, cv2.COLOR_RGB2GRAY),
        cv2.dilate(search, np.ones((45, 45), np.uint8)),
    )
    if descriptors is None or ref_desc is None:
        raise ValueError("No facial features to register")
    pairs = cv2.BFMatcher().knnMatch(ref_desc, descriptors, k=2)
    matches = [m for m, other in pairs if m.distance < 0.77 * other.distance]
    if len(matches) < 9:
        raise ValueError("Too few matched features")
    a = np.float32([ref_points[m.queryIdx].pt for m in matches])
    b = np.float32([keypoints[m.trainIdx].pt for m in matches])
    matrix, inliers = cv2.estimateAffinePartial2D(a, b, method=cv2.RANSAC, ransacReprojThreshold=2.5)
    if matrix is None or inliers.sum() < 9:
        raise ValueError("Unstable face registration")
    return cv2.warpAffine(reference, matrix, (output.shape[1], output.shape[0])), gray


def response(directory, frame):
    normal = rgb(directory / f"{frame}-0.png")
    dark = rgb(directory / f"{frame}-2.png")
    reference = rgb(directory / f"ref-{frame}.png")
    mask = face_region(normal, dark)
    aligned, gray = register(reference, normal, mask)
    gradient = np.maximum(abs(cv2.Sobel(gray, cv2.CV_32F, 1, 0)), abs(cv2.Sobel(gray, cv2.CV_32F, 0, 1)))
    interior = (cv2.erode(mask, np.ones((9, 9), np.uint8)) > 0) & (gradient < 16)
    base, target = linear(normal[interior]), linear(aligned[interior])
    # Subtracting the dark render removes the contribution of foreground particles.
    sensitivity = base - linear(dark[interior])
    observable = (sensitivity > 0.035) & (target < 0.98) & (base < 0.98)
    if np.any(observable.sum(axis=0) < 81):
        raise ValueError(f"Insufficient unsaturated samples for frame {frame}")
    gain = (target - base) / np.maximum(sensitivity, 0.001) + 1
    return [round(float(np.median(gain[observable[:, i], i])), 4) for i in range(3)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("samples", type=Path)
    parser.add_argument("schedule", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    settings = json.loads(args.schedule.read_bytes())
    groups = {key: np.round(np.median([response(args.samples, i) for i in indices], axis=0), 4).tolist()
              for key, indices in settings["groups"].items()}
    groups["identity"] = [1, 1, 1]
    keys = [[time, *groups[group]] for time, group in settings["timeline"]]
    if any(a[0] >= b[0] for a, b in zip(keys, keys[1:])):
        raise ValueError("Light response keys must be in chronological order")
    result = json.loads(args.output.read_bytes()) if args.output.exists() else {}
    result[settings["shot"]] = {k: settings[k] for k in ("reference", "referenceStart")}
    result[settings["shot"]]["keys"] = keys
    pending = args.output.with_suffix(".tmp")
    pending.write_text(json.dumps(result, indent=2, sort_keys=True) + "\n")
    pending.replace(args.output)


if __name__ == "__main__":
    main()
