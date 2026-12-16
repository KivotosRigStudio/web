"""Run with the generator dependencies: PYTHONPATH=tools python -m unittest discover -s tests."""

import unittest

import numpy as np
from build_jp_ex import authored_blends, curve_weight
from extract_ex_camera import binding_euler_rotation, mix_rotations
from scipy.spatial.transform import Rotation, Slerp


class TimelineBlendTests(unittest.TestCase):
    def test_euler_order_reproduces_native_toki_head_and_kanna_magazine(self):
        for order, angles, native_quaternion in (
            (0, [21.21821022, 4.88455629, 28.64542770], [.16786146, .08608635, .23533198, .95343095]),
            (4, [0, -91, -90], [.50434422, -.50434422, -.49561775, .49561775]),
        ):
            rotation = binding_euler_rotation({"customType": order}, angles)
            difference = rotation.inv() * Rotation.from_quat(native_quaternion)
            self.assertLess(difference.magnitude(), 1e-6)

    def test_serialized_tangents_and_default_easing(self):
        keys = [
            {"time": 0, "value": 0, "inSlope": 0, "outSlope": 1},
            {"time": 1, "value": 1, "inSlope": 1, "outSlope": 0},
        ]
        phases = np.array([0.0, 0.25, 0.5, 1.0])
        np.testing.assert_allclose(curve_weight(keys, phases, True), phases)
        incoming = curve_weight([], phases, True)
        np.testing.assert_allclose(incoming, [0.0, 0.15625, 0.5, 1.0])
        np.testing.assert_allclose(curve_weight([], phases, False), 1 - incoming)

    def test_only_authored_overlap_blends_and_both_clip_clocks_are_preserved(self):
        first = {"m_Start": 0, "m_Duration": 4, "m_TimeScale": 2, "m_ClipIn": 0.125}
        second = {"m_Start": 3, "m_Duration": 2, "m_TimeScale": 0.5, "m_ClipIn": 1}
        timeline = [("second", second), ("first", first)]
        times = np.array([2.75, 3, 3.25, 3.5, 3.75, 4, 4.1])
        self.assertEqual(list(authored_blends(timeline, times)), [])
        first.update(m_BlendOutDuration=1, m_MixOutCurve={"m_Curve": []})
        second.update(m_BlendInDuration=1, m_MixInCurve={"m_Curve": []})
        ((idx, left, t1, right, t2, weight),) = authored_blends(timeline, times)
        self.assertEqual((left, right), ("first", "second"))
        np.testing.assert_array_equal(idx, [1, 2, 3, 4])
        np.testing.assert_allclose(t1, [6.125, 6.625, 7.125, 7.625])
        np.testing.assert_allclose(t2, [1, 1.125, 1.25, 1.375])
        np.testing.assert_allclose(weight, [0, 0.15625, 0.5, 0.84375])

    def test_rotation_uses_shortest_arc_across_opposite_quaternion_signs(self):
        poses = Rotation.from_euler("xyz", [[12, 25, -70], [-65, 19, 12]], degrees=True)
        weights = np.array([0, 0.25, 0.5, 1])
        left, right = poses.as_quat()
        result = mix_rotations(np.tile(left, (4, 1)), np.tile(-right, (4, 1)), weights)
        expected = Slerp([0, 1], poses)(weights)
        difference = expected.inv() * Rotation.from_quat(result)
        np.testing.assert_allclose(difference.magnitude(), 0, atol=1e-12)
