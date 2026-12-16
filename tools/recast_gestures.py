"""Optional motion adapter for the three non-humanoid Janken rigs.

Take torso travel, tilt and bilateral reach from their own curves. Solve a
humanoid elbow for each side without copying the size of a shell, claw or leg.
Only bake transform tracks. No geometry, background or gameplay is produced.
"""
import gzip
import json
import re
import struct
import zlib

import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.spatial.transform import Rotation
import UnityPy

from build_jp_ex import animation, glb, grid
from recast_rigs import prefab_rigs, tree


def bind_pose(file):
    """Read the first frame of a locally generated, tightly packed motion GLB."""
    raw = gzip.decompress(file.read_bytes())
    end = 20 + struct.unpack_from('<I', raw, 12)[0]
    doc = json.loads(raw[20:end])
    take = doc['animations'][0]
    pose = {}
    for channel in take['channels']:
        target = channel['target']
        sample = take['samplers'][channel['sampler']]
        a = doc['accessors'][sample['output']]
        view = doc['bufferViews'][a['bufferView']]
        offset = end + 8 + view.get('byteOffset', 0) + a.get('byteOffset', 0)
        size = 4 if target['path'] == 'rotation' else 3
        pose[target['node'], target['path']] = np.frombuffer(raw, '<f4', size, offset).astype(float)
    return doc['nodes'], pose


def world(nodes, tracks, size):
    """Evaluate parent-space tracks in topological order."""
    parent = {c: i for i, n in enumerate(nodes) for c in n.get('children', [])}
    pos, rot, scale = {}, {}, {}
    for j, _ in tree(nodes, 0):
        node = nodes[j]
        def value(prop, default):
            return np.broadcast_to(tracks.get((j, prop), node.get(prop, default)), (size, len(default)))
        p = value('translation', [0, 0, 0])
        q = Rotation.from_quat(value('rotation', [0, 0, 0, 1]))
        s = value('scale', [1, 1, 1])
        if j in parent:
            k = parent[j]
            p = pos[k] + rot[k].apply(p * scale[k])
            q = rot[k] * q
            s = scale[k] * s
        pos[j], rot[j], scale[j] = p, q, s
    return pos, rot, scale, parent


def paths(nodes):
    index = {}
    for i, parts in tree(nodes, 0):
        for k in range(len(parts)):
            h = zlib.crc32('/'.join(parts[k:]).encode())
            if h not in index:
                index[h] = i
            elif index[h] != i:
                index[h] = None
    return {k: v for k, v in index.items() if v is not None}


def normalized(v):
    return v / np.maximum(1e-8, np.linalg.norm(v, axis=-1, keepdims=True))


def swing(frm, to):
    start, dst = np.broadcast_arrays(normalized(frm), normalized(to))
    axis = np.cross(start, dst)
    dot = np.sum(start * dst, axis=-1, keepdims=True)
    q = np.concatenate([axis, 1 + dot], axis=-1)
    reverse = np.linalg.norm(q, axis=-1) < 1e-7
    if np.any(reverse):
        ref = np.eye(3)[np.argmin(np.abs(start[reverse]), axis=1)]
        q[reverse, :3] = normalized(np.cross(start[reverse], ref))
        q[reverse, 3] = 0
    return Rotation.from_quat(q)


def arm_keys(label, side):
    if 'Ally' in label:
        return 'bone_arm_' + side + '_01', 'bone_claw_' + side + '1'
    if 'Boss' in label:
        return 'bone_claw_' + side + '_00', 'bone_claw_' + side + '_03'
    return 'bone_arm_' + side, 'bone_pincer_' + side + '_01'


def keys(nodes):
    return {n['name'].lower().replace(' ', '_'): i for i, n in enumerate(nodes)}


def solve(nodes, pose, human, source, idle, motion, count):
    dst = keys(nodes)
    src = keys(source)
    label = source[0]['name']
    pos, rot, scale, parent = human
    origin, orientation = idle[:2]
    live, turns = motion[:2]
    body = src['bone_body']
    hip = dst['bip001']
    spine = dst['bip001_spine1']
    tracks = {k: np.tile(v, (count, 1)) for k, v in pose.items()}
    # Normalize the source's range to the upper-body reach of the neutral pose.
    l0, l1 = (src[n] for n in arm_keys(label, 'l'))
    rest = max(.08, np.linalg.norm(origin[l1][0] - origin[l0][0]))
    gain = np.clip(.28 / rest, .35, 1.4)
    # Isolate travel from the absolute set position. Use one factor for the
    # whole path instead of flattening individual coordinates at the edges.
    delta = (live[body] - live[body][:1]) * gain
    delta[:, 1] = np.maximum(0, delta[:, 1] - np.min(delta[:, 1]) - .035)
    horizontal = delta[:, [0, 2]]
    reach = np.max(np.linalg.norm(horizontal, axis=1))
    step = np.max(np.linalg.norm(np.diff(horizontal, axis=0), axis=1), initial=0.)
    delta[:, [0, 2]] *= min(1., 1.05 / max(reach, .01), .045 / max(step, .001))
    vertical = delta[:, 1]
    rise = np.max(np.abs(np.diff(vertical)), initial=0.)
    vertical *= min(1., .5 / max(np.max(vertical), .01), .045 / max(rise, .001))
    local = rot[parent[hip]].inv().apply(delta) / scale[parent[hip]]
    tracks[hip, 'translation'] = local + pose.get((hip, 'translation'), nodes[hip]['translation'])
    body_turn = turns[body] * orientation[body].inv()
    forward = body_turn.apply([0, 0, 1])
    up = body_turn.apply([0, 1, 0])
    # Jumping between two claw poses in a single simulation frame is too
    # abrupt for an articulated arm. Smooth goals, never joint lengths.
    lean = Rotation.from_rotvec(gaussian_filter1d(np.column_stack(
        (-forward[:, 1] * .45, forward[:, 0] * .6, -up[:, 0] * .45)), 1.35, axis=0, mode='nearest'))
    tracks[spine, 'rotation'] = (rot[parent[spine]].inv() * lean * rot[spine]).as_quat()
    for side in ('l', 'r'):
        upper, lower, wrist = (dst[f'bip001_{side}_{n}'] for n in ('upperarm', 'forearm', 'hand'))
        first, last = (src[n] for n in arm_keys(label, side))
        direction = live[last] - live[first]
        target_sign = np.sign(pos[upper][0, 0] - pos[spine][0, 0])
        direction[:, 0] *= target_sign * np.sign(origin[first][0, 0] - origin[body][0, 0])
        extension = np.linalg.norm(direction, axis=1, keepdims=True) / rest
        # Constrain the elbow to the outside of the chest and avoid the
        # singularity of a perfectly straight arm at full extension.
        aim = normalized(direction)
        aim[:, 0] = target_sign * np.clip(aim[:, 0] * target_sign, .22, .85)
        aim[:, 2] = np.maximum(.14, aim[:, 2])
        # Averages of near-opposed vectors collapse. The forward half-space
        # lets us interpolate azimuth and elevation without a wrap at pi.
        azimuth = np.arctan2(aim[:, 0], aim[:, 2])
        elevation = np.arctan2(aim[:, 1], np.hypot(aim[:, 0], aim[:, 2]))
        azimuth, elevation = gaussian_filter1d(
            np.stack([azimuth, elevation]), 2.15, axis=1, mode='nearest')
        aim = np.column_stack((np.sin(azimuth) * np.cos(elevation), np.sin(elevation),
                               np.cos(azimuth) * np.cos(elevation)))
        extension = gaussian_filter1d(extension, 2.15, axis=0, mode='nearest')
        pole = np.array([target_sign * .7, -1., -.6])
        bend = normalized(pole - np.sum(aim * pole, axis=1, keepdims=True) * aim)
        a, b = pos[lower] - pos[upper], pos[wrist] - pos[lower]
        u, v = np.linalg.norm(a), np.linalg.norm(b)
        reach = (u + v) * np.clip(.72 + .28 * (extension - 1), .5, .96)
        along = (u*u - v*v + reach*reach) / (2 * reach)
        elbow = aim * along + bend * np.sqrt(np.maximum(0, u*u - along*along))
        arm = swing(a, elbow) * rot[upper]
        hand = swing(b, aim * reach - elbow) * rot[lower]
        tracks[upper, 'rotation'] = ((lean * rot[parent[upper]]).inv() * arm).as_quat()
        tracks[lower, 'rotation'] = (arm.inv() * hand).as_quat()
    return tracks


def bake_gestures(directory, output, actions, asset, slug, fps=60):
    prefab = sorted(directory.glob('minigame-janken-character-*-prefabs-*.bundle'))
    clips = sorted(directory.glob('assets-*-minigame-janken-*-animationclips-*.bundle'))
    if not prefab or not clips:
        return []
    template = next((a for a in actions if a['id'] == 'formation/aru-original-formation-idle'), None)
    if not template:
        return []
    nodes, pose = bind_pose(output / template['file'])
    human = world(nodes, pose, 1)
    rigs = []
    for item in prefab_rigs(prefab[0], re.compile('^bone_body$', re.I)):
        source = item['nodes']
        if source[0]['name'].endswith('_01'):
            rigs.append((source, paths(source)))
    if not rigs:
        return []
    records, reference, tasks = [], {}, []
    for file in clips:
        env = UnityPy.load(file.read_bytes())
        for obj in env.objects:
            if obj.type.name != 'AnimationClip':
                continue
            name = obj.peek_name()
            if not re.match('^Minigame_858_Animation_(?:Ally|Enemy)_', name) or '_Cam_' in name:
                continue
            clip = obj.read()
            hashes = {b.path for b in clip.m_ClipBindingConstant.genericBindings if b.typeID == 4}
            source, lookup = max(rigs, key=lambda rig: len(hashes & rig[1].keys()))
            selected = hashes & lookup.keys()
            if len(selected) < 10 or keys(source)['bone_body'] not in {lookup[h] for h in selected}:
                continue
            label = source[0]['name']
            start = clip.m_MuscleClip.m_StartTime
            duration = clip.m_MuscleClip.m_StopTime - start
            times = grid(duration, fps)
            sampled = world(source, animation(obj, times + start, lookup), len(times))
            if re.fullmatch('Minigame_858_Animation_(Ally|Enemy_Normal|Enemy_BOSS)_Idle', name):
                reference[label] = world(source, animation(obj, times[:1] + start, lookup), 1)
            tasks.append((label, source, name, times, sampled, len(selected), len(hashes)))
    for label, source, name, times, sampled, matched, total in sorted(tasks, key=lambda t: t[2]):
        tracks = solve(nodes, pose, human, source, reference[label], sampled, len(times))
        data = gzip.compress(glb(nodes, {name: (times, tracks)}), 3, mtime=0)
        records.append(dict(id='gesture/' + slug(name), name=name, kind='game', mapping='gesture',
                            duration=float(times[-1]), matched=matched, paths=total, rig=label,
                            file=asset(output, data, '.glb.gz')))
    return records
