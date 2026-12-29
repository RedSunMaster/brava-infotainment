"""
Makes public/models/brava.glb, the owner's Fiat Brava as the car on the map, from the full Blender model of it.

    blender -b <car.blend> --python tools/make-brava-puck.py -- [--out public/models/brava.glb] [--cache <folder>]

Needs only Blender (5.x: its numpy and openvdb). Takes about two minutes; --cache keeps the first step, for trying things in the others.

The car has 9.5 million triangles of real shut lines, lamps and rubbers, which turn to mush when simply reduced. So:
 1. The outer panels are put in a grid of 8 mm cells, and a ball of 2 cm is rolled over them from outside. Where it cannot go is the
    car: one closed skin with no gaps, no inside, and real wheel arches. The skin is then pulled back onto the panels themselves.
 2. Every point of the skin gets the part it lies on (paint, glass, strip, lamp ...), and the skin is cut along the borders between them.
 3. It is reduced to the triangles we can afford by quadric error, with the borders held, so the colours stay crisp.
 4. Light from the sky and a soft sun from above are baked into the colours. The map's canvas has no lights to work out.
Only the left half is made; the right is its mirror image. Wheel and number plates are built from their measurements.
For the line round the car in fog there is a third, very plain mesh: a skin 16 cm outside the car and its wheels.

In the file: front +Z, up +Y, the car's left +X, on the ground at y = 0, half its length at z = 0; 2.5 units to a metre.
COLOR_0 holds the screen's own colours (the puck's canvas does no conversion). _KIND is what a corner is: 0 body, 1 glass,
2 head lamp, 3 tail or brake lamp. The nodes: Body, Wheel_FL, Wheel_FR, Wheel_RL, Wheel_RR (all four one mesh), and Outline (only its shape).
"""
import bpy, heapq, json, math, os, struct, sys, time
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

UNITS = 2.5                 # of the map's scene to a metre
TRIANGLES = 12000           # in all, with four wheels and the outline
OUTLINE, LINE = 800, 0.16   # of them for the outline, and how far outside the car it is (metres)
CELL, BALL = 0.008, 0.020   # metres
LOW, HIGH = np.array([-0.1, -2.26, 0.10]), np.array([1.08, 2.18, 1.54])

# ── What the skin is made of ─────────────────────────────────────────────────
PAINT, GLASS, FRAME, PLASTIC, HEAD, RED, SMOKE, BRAKE, INTAKE, MIRROR, HANDLE, WELL, FLOOR, AMBER, REFLEX, FRIT, GUTTER, CUP = PARTS = range(18)
KIND = {GLASS: 1, HEAD: 2, RED: 3, BRAKE: 3}
SCREEN = lambda hexed: tuple(int(hexed[i:i + 2], 16) / 255 for i in (0, 2, 4))
COLOUR = {
	PAINT: SCREEN("ffffff"), GLASS: SCREEN("3a454e"), FRAME: SCREEN("1e2125"), PLASTIC: SCREEN("272a2e"), HEAD: SCREEN("b9c6cf"), RED: SCREEN("d3101f"),
	SMOKE: SCREEN("8f9499"), BRAKE: SCREEN("c01022"), INTAKE: SCREEN("15171a"), MIRROR: SCREEN("33373c"), HANDLE: SCREEN("2b2e32"), WELL: SCREEN("0f1012"),
	FLOOR: SCREEN("0f1012"), AMBER: SCREEN("f08a1c"), REFLEX: SCREEN("c8202a"), FRIT: SCREEN("171a1e"), GUTTER: SCREEN("a7abaf"), CUP: SCREEN("ffffff"),
}
# The panels the ball rolls over: the object's name, and the part it is (or the part for each material).
SKIN = [
	*((n, PAINT) for n in ("Body_Side_L", "Door_Outer_Skin_FL", "Door_Outer_Skin_RL", "Wing_L", "Bonnet", "Roof", "Tailgate_Skin", "Tailgate_Shell", "Bumper_Front", "Bumper_Front_Top_Edge",
		"Grille_Panel", "Fog_Lamp_Blank_L", "Tailgate_Grab_Pressing", "Tailgate_Grab_Lip")),
	# The hollows behind the door handles: only there to close the doors, and stretched flat again in `skin`.
	("Door_Handle_Cup_FL", CUP), ("Door_Handle_Cup_RL", CUP),
	("Bumper_Rear", {"paint": PAINT, "plastic_matt": PLASTIC}),
	*((n, FRAME) for n in ("Door_Frame_FL", "Door_Frame_RL", "Door_Waist_Moulding_FL", "Door_Waist_Moulding_RL", "Windscreen_Moulding_L", "Door_Glass_Seal_FL", "Door_Glass_Seal_RL",
		"Door_Mirror_Corner_Rubber_FL", "Scuttle", "Windscreen_Lower_Seal")),
	*((n, GLASS) for n in ("Door_Glass_FL", "Door_Glass_RL", "Windscreen", "Tailgate_Glass")),
	*((n, PLASTIC) for n in ("Bumper_Front_Valance", "Bumper_Rear_Lower", "Sill_Cover_FL", "Sill_Cover_Main_L", "Bumper_Rear_Arch_Flap_L")),
	("Underbody_Floor", {"ub_sill_flank": PLASTIC}),
	("Headlamp_Lens_L", HEAD), ("Tail_Lamp_Lens_Top_L", RED), ("Tail_Lamp_Lens_Middle_L", SMOKE), ("Tail_Lamp_Lens_Bottom_L", RED), ("Tailgate_Brake_Light_Lens", BRAKE),
	*((n, INTAKE) for n in ("Bumper_Intake_Back", "Bumper_Intake_Blank_L", "Bumper_Intake_Surround", "Bumper_Intake_Deflector_L", "Fog_Lamp_Hole_L")),
	*((n, MIRROR) for n in ("Door_Mirror_Shell_L", "Door_Mirror_Mounting_Arm_L", "Door_Mirror_Bezel_L", "Door_Mirror_Glass_L")),
]
# Things painted onto the skin where they stand in front of it, seen square on, and made this much bigger all round (metres): at a hundred
# pixels a car the true sizes would come and go as it turns. The strips are painted on too: standing proud, they showed from above as a dotted
# black line round the car. A bar with round ends, for what is simpler than its real shape: the way it is seen, its two ends, half its height.
SIDE, FRONT = (1, 2), (0, 2)
PAINTED = [
	("Tailgate_Frit", FRIT, 0.0), ("Windscreen_Frit", FRIT, 0.0), ("Roof_Moulding_L", GUTTER, 0.008),
	("Door_Rubbing_Strip_FL", PLASTIC, 0.007), ("Door_Rubbing_Strip_RL", PLASTIC, 0.007), ("Bumper_Rubbing_Strip_L", PLASTIC, 0.004), ("Bumper_Rear_Strip", PLASTIC, 0.004),
	((SIDE, (-0.040, 0.773), (0.138, 0.778), 0.024), HANDLE, 0), ((SIDE, (0.970, 0.829), (1.142, 0.834), 0.024), HANDLE, 0),
	((FRONT, (0.062, 0.556), (0.184, 0.556), 0.017), INTAKE, 0),
	("Tail_Lamp_Lens_Top_L", RED, 0.006), ("Tail_Lamp_Lens_Bottom_L", RED, 0.004), ("Tailgate_Brake_Light_Lens", BRAKE, 0.006),
	("Side_Repeater_Lens_L", AMBER, 0.006), ("Bumper_Rear_Reflector_L", REFLEX, 0.004),
]
# How much an error in the shape matters: nobody looks into the wheel wells or under the car.
WEIGHT = {WELL: 0.02, FLOOR: 0.03, INTAKE: 0.3, FRAME: 0.6}
UPRIGHT = 0.2               # the least a triangle may face the way its corners' normals do (their dot product)

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
option = lambda name, default: args[args.index(name) + 1] if name in args else default
OUT = os.path.abspath(option("--out", os.path.join(os.path.dirname(os.path.abspath(__file__)), "../public/models/brava.glb")))
CACHE = option("--cache", None)
started = time.time()
say = lambda *what: print(f"[{time.time() - started:6.1f}s]", *what, flush=True)


# ── Reading the car ──────────────────────────────────────────────────────────
def scene():
	found = next(s for s in bpy.data.scenes if s.name.split()[-1] == "Brava")
	bpy.context.window.scene = found
	return found, bpy.context.evaluated_depsgraph_get()

def mesh_of(name):
	"""An object's points and triangles in the car's own metres, and the material of each triangle."""
	sc, graph = scene()
	thing = sc.objects[name].evaluated_get(graph)
	mesh = thing.to_mesh()
	mesh.calc_loop_triangles()
	points = np.empty(len(mesh.vertices) * 3); mesh.vertices.foreach_get("co", points)
	corners = np.empty(len(mesh.loop_triangles) * 3, int); mesh.loop_triangles.foreach_get("vertices", corners)
	slots = np.empty(len(mesh.loop_triangles), int); mesh.loop_triangles.foreach_get("material_index", slots)
	names = [m.name if m else "" for m in mesh.materials] or [""]
	world = np.array(thing.matrix_world)
	points = points.reshape(-1, 3) @ world[:3, :3].T + world[:3, 3]
	thing.to_mesh_clear()
	return points, corners.reshape(-1, 3), np.array(names, object)[np.minimum(slots, len(names) - 1)]

def join(parts):
	points, triangles, labels, base = [], [], [], 0
	for p, t, l in parts:
		points.append(p); triangles.append(t + base); labels.append(np.broadcast_to(l, len(t))); base += len(p)
	return np.concatenate(points), np.concatenate(triangles), np.concatenate(labels).astype(int)

def sheet(a, b, c, d):
	return np.array([a, b, c, d], float), np.array([[0, 1, 2], [0, 2, 3]])

def skin_parts():
	parts = []
	for name, label in SKIN:
		points, triangles, materials = mesh_of(name)
		if isinstance(label, dict):
			keep = np.array([m in label for m in materials])
			triangles, tags = triangles[keep], np.array([label[m] for m in materials[keep]])
		else: tags = np.full(len(triangles), label)
		# The left half, and a little over the middle.
		keep = points[triangles][:, :, 0].max(1) > -0.12
		parts.append((points, triangles[keep], tags[keep]))
	# Under the car a flat floor, and the wheel wells as plain drums: the real liners have openings into the engine bay.
	wells = [(-1.268, 0.336), (1.264, 0.345)]
	floor = lambda *corners: parts.append((*sheet(*corners), FLOOR))
	floor((-0.12, -1.6, 0.225), (0.57, -1.6, 0.225), (0.57, 1.5, 0.225), (-0.12, 1.5, 0.225))
	floor((-0.12, -2.03, 0.195), (0.57, -2.0, 0.195), (0.57, -1.6, 0.225), (-0.12, -1.6, 0.225))
	floor((0.56, -2.0, 0.195), (0.76, -1.8, 0.195), (0.79, wells[0][0] - wells[0][1], 0.20), (0.56, wells[0][0] - wells[0][1], 0.225))
	floor((0.56, wells[0][0] + wells[0][1], 0.225), (0.79, wells[0][0] + wells[0][1], 0.225), (0.79, wells[1][0] - wells[1][1], 0.225), (0.56, wells[1][0] - wells[1][1], 0.225))
	floor((-0.12, 1.5, 0.225), (0.57, 1.5, 0.225), (0.57, 1.95, 0.30), (-0.12, 1.99, 0.30))
	floor((0.56, 1.5, 0.225), (0.80, 1.55, 0.29), (0.79, 1.72, 0.30), (0.56, 1.95, 0.30))
	for y, r in wells:
		round_ = [(y - r, 0.225)] + [(y - r * math.cos(math.pi * k / 24), 0.288 + r * math.sin(math.pi * k / 24)) for k in range(25)] + [(y + r, 0.225)]
		for (y0, z0), (y1, z1) in zip(round_, round_[1:]):
			parts.append((*sheet((0.57, y0, z0), (0.80, y0, z0), (0.80, y1, z1), (0.57, y1, z1)), WELL))
			parts.append((*sheet((0.57, y0, z0), (0.57, y1, z1), (0.57, y1, 0.225), (0.57, y0, 0.225)), WELL))
	return join(parts)


# ── 1. The skin ──────────────────────────────────────────────────────────────
def spots(points, triangles, step):
	"""Points all over the triangles, no further apart than `step`."""
	span = lambda a, b, c: np.sqrt(np.maximum.reduce([((a - b) ** 2).sum(1), ((b - c) ** 2).sum(1), ((c - a) ** 2).sum(1)]))
	a, b, c = (points[triangles[:, i]] for i in range(3))
	# The big ones in four first, until they are small.
	while (big := span(a, b, c) > 8 * step).any():
		d, e, f = (a[big] + b[big]) / 2, (b[big] + c[big]) / 2, (c[big] + a[big]) / 2
		a, b, c = np.concatenate([a[~big], a[big], d, f, d]), np.concatenate([b[~big], d, b[big], e, e]), np.concatenate([c[~big], f, e, c[big], f])
	cuts, out = np.ceil(span(a, b, c) / step).astype(int).clip(1), []
	for n in np.unique(cuts):
		pick = cuts == n
		for i in range(n + 1):
			for j in range(n + 1 - i): out.append((a[pick] * i + b[pick] * j + c[pick] * (n - i - j)) / n)
	return np.concatenate(out)

def away(filled, reach):
	"""How far each cell is from the nearest filled one, in cells, up to `reach`."""
	far = np.where(filled, 0, 1e6).astype(np.float32)
	for axis in range(3):
		near = far.copy()
		for k in range(1, reach + 1):
			ahead, behind = [slice(None)] * 3, [slice(None)] * 3
			ahead[axis], behind[axis] = slice(k, None), slice(None, -k)
			a, b = tuple(ahead), tuple(behind)
			np.minimum(near[b], far[a] + k * k, out=near[b]); np.minimum(near[a], far[b] + k * k, out=near[a])
		far = near
	return np.sqrt(np.minimum(far, reach * reach))

def flood(free):
	"""The free cells that can be reached from the top of the grid."""
	seen = np.zeros_like(free); seen[:, :, -1] = free[:, :, -1]
	count = -1
	while seen.sum() != count:
		count = seen.sum()
		for axis in range(3):
			s, f = np.moveaxis(seen, axis, 0), np.moveaxis(free, axis, 0)
			for order in (range(1, len(s)), range(len(s) - 2, -1, -1)):
				step = 1 if order.step > 0 else -1
				for i in order: s[i] |= s[i - step] & f[i]
	return seen

def neighbours(count, triangles):
	edges = np.concatenate([triangles[:, [0, 1]], triangles[:, [1, 2]], triangles[:, [2, 0]]])
	edges = np.unique(np.sort(edges, 1), axis=0)
	both = np.concatenate([edges, edges[:, ::-1]])
	return both[:, 0], both[:, 1], np.bincount(both[:, 0], minlength=count).clip(1)

def spread(values, links):
	"""Each point's neighbours' mean."""
	at, other, many = links
	if values.ndim == 1: return np.bincount(at, values[other], len(many)) / many
	return np.stack([np.bincount(at, values[other, k], len(many)) / many for k in range(values.shape[1])], 1)

def normals_of(points, triangles):
	face = np.cross(points[triangles[:, 1]] - points[triangles[:, 0]], points[triangles[:, 2]] - points[triangles[:, 0]])
	out = np.stack([sum(np.bincount(triangles[:, i], face[:, k], len(points)) for i in range(3)) for k in range(3)], 1)
	return out / np.linalg.norm(out, axis=1, keepdims=True).clip(1e-12)

def tree(points, triangles):
	return BVHTree.FromPolygons([Vector(p) for p in points], triangles.tolist())

def skin():
	import openvdb
	points, triangles, labels = skin_parts()
	say("panels", len(triangles))
	shape = np.ceil((HIGH - LOW) / CELL).astype(int) + 1
	where = np.round((spots(points, triangles, CELL * 0.7) - LOW) / CELL).astype(int)
	where = where[((where >= 0) & (where < shape)).all(1)]
	filled = np.zeros(shape, bool); filled[tuple(where.T)] = True
	ball = BALL / CELL
	outside = flood(away(filled, math.ceil(ball) + 1) > ball)
	depth = away(outside, math.ceil(ball) + 4)
	for axis in range(3):
		wide = np.pad(depth, [(1, 1) if k == axis else (0, 0) for k in range(3)], mode="edge")
		take = lambda a, b: tuple(slice(a, b) if k == axis else slice(None) for k in range(3))
		depth = (wide[take(0, -2)] + 2 * wide[take(1, -1)] + wide[take(2, None)]) / 4
	say("cells", shape, "in the car", round(float((depth > ball).mean()), 3))
	grid = openvdb.FloatGrid(0.0)
	grid.copyFromArray(depth.astype(np.float32))
	p, t, q = grid.convertToPolygons(isovalue=ball)
	t = np.concatenate([np.asarray(t, int).reshape(-1, 3), q[:, [0, 1, 2]].astype(int), q[:, [0, 2, 3]].astype(int)])
	p = p.astype(float) * CELL + LOW
	if (np.einsum("ij,ij->i", p[t[:, 0]], np.cross(p[t[:, 1]], p[t[:, 2]])).sum()) < 0: t = t[:, ::-1]
	say("skin", len(t))
	# Pulled back onto the panels, along its own normals; smoothed, so a shut line does not leave a dent.
	real, links = tree(points, triangles), neighbours(len(p), t)
	for turn in range(2):
		n = normals_of(p, t)
		for _ in range(3): n = n + spread(n, links); n /= np.linalg.norm(n, axis=1, keepdims=True).clip(1e-9)
		pull, own = np.zeros(len(p)), tree(p, t)
		for i in range(len(p)):
			hit = real.find_nearest(p[i], 0.016)
			if hit[0] is not None: pull[i] = np.dot(np.array(hit[0]) - p[i], n[i])
			# The lip of a wheel arch is one panel with skin on both sides, and both would be pulled onto it, and through each other. The side
			# that faces into the car or the ground stays off it, for a lip a centimetre or so thick.
			if (n[i, 0] < -0.2 or n[i, 2] < -0.5) and own.ray_cast(Vector(p[i] - n[i] * 0.001), Vector(-n[i]), 0.03)[0] is not None: pull[i] = 0.004
		for _ in range(3): pull = 0.5 * pull + 0.5 * spread(pull, links)
		p = p + n * pull[:, None]
		for _ in range(3): p = p + 0.5 * (spread(p, links) - p); p = p - 0.53 * (spread(p, links) - p)
	flat = np.zeros(len(p), bool)
	for i in np.flatnonzero((p[:, 0] > 0.7) & (p[:, 2] > 0.65) & (p[:, 2] < 0.95)): flat[i] = labels[real.find_nearest(p[i])[2]] == CUP
	for _ in range(3): flat = spread(flat * 1.0, links) > 0
	at, other, _ = links; own = flat[at]; index = np.cumsum(flat) - 1; row, other = index[at[own]], other[own]; size = np.bincount(row)[:, None]
	for _ in range(1500): p[flat] = np.stack([np.bincount(row, p[other, k]) for k in range(3)], 1) / size
	say("on the panels")
	return p, t, points, triangles, labels


# ── 2. The parts ─────────────────────────────────────────────────────────────
def part_of(p, t, points, triangles, labels):
	"""How much each point belongs to each part: the border runs where two are equal."""
	n, links, real, roof = normals_of(p, t), neighbours(len(p), t), tree(points, triangles), tree(*mesh_of("Roof")[:2])
	for _ in range(2): n = n + spread(n, links); n /= np.linalg.norm(n, axis=1, keepdims=True).clip(1e-9)
	painted = []
	for name, label, grow in PAINTED:
		if isinstance(name, str): q, s, _ = mesh_of(name); painted.append((label, grow, q.min(0) - 0.06, q.max(0) + 0.06, tree(q, s)))
		else: painted.append((label, name, None, None, None))
	def look(p, n):
		tag = np.empty(len(p), int)
		for i in range(len(p)): tag[i] = labels[real.find_nearest(p[i] + n[i] * 0.004)[2]]
		tag[tag == CUP] = PAINT
		for label, grow, low, high, shape in painted:
			if shape is None:
				axes, start, end, half = grow
				q, a, b = p[:, axes], np.array(start), np.array(end)
				along = ((q - a) @ (b - a) / ((b - a) @ (b - a))).clip(0, 1)[:, None]
				tag[(np.linalg.norm(q - a - along * (b - a), axis=1) < half) & (n[:, 0] > 0.7 if axes == SIDE else n[:, 1] < -0.6)] = label
				continue
			for i in np.flatnonzero(((p > low) & (p < high)).all(1)):
				# Looking straight at the skin here: is the thing in the way, or only just beside it?
				if shape.ray_cast(Vector(p[i] + n[i] * 0.05), Vector(-n[i]), 0.075)[0] is None:
					beside = shape.find_nearest(p[i] + n[i] * 0.004, 0.05) if grow else (None,)
					if beside[0] is None: continue
					off = np.array(beside[0]) - p[i]; off -= n[i] * np.dot(off, n[i])
					if np.linalg.norm(off) > grow: continue
				# Not the patch behind the inside mirror.
				if label == FRIT and (tag[i] != GLASS or (p[i, 1] < 0 and p[i, 2] > 1.2 and p[i, 0] < 0.2 and roof.find_nearest(p[i], 0.045)[0] is None)): continue
				tag[i] = label
		return tag
	share = np.eye(len(PARTS))[look(p, n)]
	# Near a border one look a point gives a line with the grid's steps in it: there it is the mean of a dozen, round about.
	near = (spread(share, links).max(1) < 1) * 1.0
	for _ in range(2): near = (spread(near, links) + near > 0) * 1.0
	near = np.flatnonzero(near); up = n[near]
	side = np.cross(up, np.where(np.abs(up[:, 2:]) < 0.8, (0, 0, 1), (0, 1, 0))); side /= np.linalg.norm(side, axis=1, keepdims=True); over = np.cross(up, side)
	share[near] = 0
	for k in range(12): out, turn = CELL * math.sqrt((k + 0.5) / 12), k * 2.39996; share[near] += np.eye(len(PARTS))[look(p[near] + side * out * math.cos(turn) + over * out * math.sin(turn), up)] / 12
	for _ in range(2): share = 0.5 * share + 0.5 * spread(share, links)
	return share

def cut(p, t, share, *more):
	"""Cuts the triangles along the borders between the parts. Gives the points, triangles, the part of each triangle, and `more` at the new points."""
	tag = share.argmax(1)
	many = len(p)
	edges = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])
	ends = np.unique(np.sort(edges[tag[edges[:, 0]] != tag[edges[:, 1]]], 1), axis=0)
	a, b = ends.T; rows = np.arange(len(ends))
	at_a = share[a, tag[a]] - share[a, tag[b]]; at_b = share[b, tag[a]] - share[b, tag[b]]
	along = (at_a / (at_a - at_b).clip(1e-9)).clip(0.03, 0.97)[:, None]
	mix = lambda v: np.concatenate([v, v[a] * (1 - along) + v[b] * along])
	fresh = {(i, j): many + k for k, (i, j) in enumerate(ends.tolist())}
	plain = (tag[t[:, 0]] == tag[t[:, 1]]) & (tag[t[:, 1]] == tag[t[:, 2]])
	out, parts, centres = t[plain].tolist(), tag[t[plain][:, 0]].tolist(), []
	new = lambda i, j: fresh[(i, j) if i < j else (j, i)]
	for i, j, k in t[~plain].tolist():
		x, y, z = tag[i], tag[j], tag[k]
		if x != y and y != z and x != z:
			m = many + len(ends) + len(centres); centres.append((i, j, k))
			for u, v, w in ((i, j, k), (j, k, i), (k, i, j)): out += [[u, new(u, v), m], [u, m, new(w, u)]]; parts += [tag[u]] * 2
			continue
		if x == y: i, j, k = k, i, j
		elif x == z: i, j, k = j, k, i
		e, f = new(i, j), new(k, i)
		out += [[i, e, f], [e, j, k], [e, k, f]]; parts += [tag[i], tag[j], tag[j]]
	centre = np.array(centres, int).reshape(-1, 3)
	return (*(np.concatenate([mix(v), v[centre].mean(1)]) for v in (p, *more)), np.array(out), np.array(parts))


def comb(p, t, parts):
	"""Takes the grid's steps out of the borders: each is smoothed along itself, and does not shrink."""
	edge = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]); face = np.tile(np.arange(len(t)), 3)
	order = np.lexsort(np.sort(edge, 1).T); edge, face = np.sort(edge, 1)[order], face[order]
	same = np.flatnonzero((edge[1:] == edge[:-1]).all(1))
	border = edge[same[parts[face[same]] != parts[face[same + 1]]]]
	at, other = np.concatenate([border, border[:, ::-1]]).T
	many = np.bincount(at, minlength=len(p)); free = (many == 2) & (p[:, 0] > 0)
	for turn in range(40):
		mean = np.stack([np.bincount(at, p[other, k], len(p)) for k in range(3)], 1)[free] / 2
		p[free] += (0.5 if turn % 2 == 0 else -0.52) * (mean - p[free])
	return p


def smooth_normals(p, t, links=None):
	"""The normals of the full skin, softened a little, so the light runs smoothly over the big triangles."""
	n, links, middle = normals_of(p, t), links or neighbours(len(p), t), p[:, 0] == 0
	for _ in range(4):
		n[middle, 0] = 0
		n = n + spread(n, links); n /= np.linalg.norm(n, axis=1, keepdims=True).clip(1e-9)
	n[middle, 0] = 0
	return n

def slant(p, t, n):
	"""How far each triangle faces the way its corners' normals do: 1 the same way, less than 0 inside out."""
	face, way = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]]), n[t].sum(1)
	return np.einsum("ij,ij->i", face, way) / (np.linalg.norm(face, axis=1) * np.linalg.norm(way, axis=1)).clip(1e-15)

def unfold(p, t):
	"""In tight creases, and beside combed borders, a few tiny triangles are folded over. Their corners are drawn towards their neighbours until they lie flat: a millimetre or two."""
	links, middle = neighbours(len(p), t), p[:, 0] == 0
	for turn in range(60):
		bad = slant(p, t, smooth_normals(p, t, links)) < 2 * UPRIGHT
		if not bad.any(): break
		near = np.zeros(len(p)); near[t[bad]] = 1
		# What will not come loose is given more room.
		if turn > 15: near += spread(near, links)
		p += 0.5 * (near > 0)[:, None] * (spread(p, links) - p); p[middle, 0] = 0
	say("unfolded in", turn, "turns,", int(bad.sum()), "left")
	return p


# ── 3. Fewer triangles ───────────────────────────────────────────────────────
def reduce(p, t, parts, light, facing, target):
	"""Garland and Heckbert's quadric error, with the borders between parts, and the middle of the car, held in place. No triangle ends up facing away from its corners' normals (`facing`)."""
	count = len(p)
	normal = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])
	size = np.linalg.norm(normal, axis=1); normal /= size.clip(1e-15)[:, None]
	weight = size * 0.5 * np.array([WEIGHT.get(k, 1.0) for k in range(len(PARTS))])[parts]
	upper = [(0, 0), (0, 1), (0, 2), (0, 3), (1, 1), (1, 2), (1, 3), (2, 2), (2, 3), (3, 3)]
	quadric = np.zeros((count, 10))
	def add(at, plane, w):
		for k, (i, j) in enumerate(upper): quadric[:, k] += np.bincount(at, w * plane[:, i] * plane[:, j], count)
	plane = np.concatenate([normal, -np.einsum("ij,ij->i", normal, p[t[:, 0]])[:, None]], 1)
	for i in range(3): add(t[:, i], plane, weight / 3)
	# The edges: between which triangles?
	edge = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]); face = np.tile(np.arange(len(t)), 3)
	order = np.lexsort(np.sort(edge, 1).T); edge, face = np.sort(edge, 1)[order], face[order]
	same = np.flatnonzero((edge[1:] == edge[:-1]).all(1))
	border = same[parts[face[same]] != parts[face[same + 1]]]
	alone = np.setdiff1d(np.arange(len(edge)), np.concatenate([same, same + 1]))
	assert (np.abs(p[edge[alone]][:, :, 0]) < 1e-6).all(), "the skin has a hole"
	for rows, sides, heavy in ((border, (0, 1), 6.0), (alone, (0,), 6.0)):
		ends = edge[rows]; along = p[ends[:, 1]] - p[ends[:, 0]]
		for side in sides:
			across = np.cross(along, normal[face[rows + side]]); across /= np.linalg.norm(across, axis=1).clip(1e-12)[:, None]
			wall = np.concatenate([across, -np.einsum("ij,ij->i", across, p[ends[:, 0]])[:, None]], 1)
			# Borders deep in the wheel wells matter as little as the wells do.
			w = heavy * (along ** 2).sum(1) * np.minimum(1, np.maximum(weight[face[rows]] / size[face[rows]].clip(1e-12), weight[face[rows + (1 if len(sides) > 1 else 0)]] / size[face[rows + (1 if len(sides) > 1 else 0)]].clip(1e-12)) * 2)
			for i in range(2): add(ends[:, i], wall, w)
	held = [set() for _ in range(count)]
	for i, j in np.concatenate([edge[border], edge[alone]]).tolist(): held[i].add(j); held[j].add(i)
	middle = np.zeros(count, bool); middle[edge[alone].ravel()] = True; middle = middle.tolist()
	light, facing = light.tolist(), facing.tolist()
	where, Q, faces = p.tolist(), quadric.tolist(), t.tolist()
	round_ = [set() for _ in range(count)]
	for f, (i, j, k) in enumerate(faces): round_[i].add(f); round_[j].add(f); round_[k].add(f)
	stamp = [0] * count

	def best(i, j):
		q = [x + y for x, y in zip(Q[i], Q[j])]
		a, b, c, d, e, f, g, h, l, m = q
		mid = middle[i] or middle[j]
		error = lambda x, y, z: x * (a * x + 2 * (b * y + c * z + d)) + y * (e * y + 2 * (f * z + g)) + z * (h * z + 2 * l) + m
		P, R = where[i], where[j]
		long = (P[0] - R[0]) ** 2 + (P[1] - R[1]) ** 2 + (P[2] - R[2]) ** 2
		# A corner where three borders meet stays where it is.
		fixed = [v for v in (i, j) if len(held[v]) > 2]
		if fixed: options = [where[fixed[0]]]
		else:
			options = [((P[0] + R[0]) / 2, (P[1] + R[1]) / 2, (P[2] + R[2]) / 2), P, R]
			if mid:
				det = e * h - f * f
				if det > 1e-4 * (e + h) ** 2: options.insert(0, (0.0, (-g * h + l * f) / det, (-l * e + g * f) / det))
			else:
				A, B, C = e * h - f * f, c * f - b * h, b * f - c * e
				det = a * A + b * B + c * C
				if det > 1e-5 * (a + e + h) ** 3:
					D, E_, F = a * h - c * c, b * c - a * f, a * e - b * b
					options.insert(0, (-(A * d + B * g + C * l) / det, -(B * d + D * g + E_ * l) / det, -(C * d + E_ * g + F * l) / det))
			x = options[0]
			if (x[0] - P[0]) ** 2 + (x[1] - P[1]) ** 2 + (x[2] - P[2]) ** 2 > 2.5 * long: options.pop(0)
		at = min(options, key=lambda v: error(*v))
		# A little against long triangles, and more where the light changes along them: the big panels need points for the light to run over.
		return error(*at) + long * (3e-7 + 1.5e-4 * (light[i] - light[j]) ** 2) * (1 if P[2] > 0.3 else 0.02), at

	heap = []
	def push(i, j):
		if len(held[i]) and len(held[j]) and j not in held[i]: return
		if len(held[i]) > 2 and len(held[j]) > 2: return
		cost, at = best(i, j)
		heapq.heappush(heap, (cost, i, j, stamp[i], stamp[j], tuple(at)))
	for i, j in np.unique(edge, axis=0).tolist(): push(i, j)
	say("reducing", len(faces), "to", target)
	left = len(faces)
	def turned(v, gone, at, way):
		"""Would a triangle round v flip or become a sliver? Looked at step by step, one could still turn over a little at a time: so it is also held to `way`, the new point's normal, and its other corners'."""
		for f in round_[v]:
			c = faces[f]
			if gone in c: continue
			k = c.index(v); r, s = where[c[(k + 1) % 3]], where[c[(k + 2) % 3]]; o = where[v]
			ux, uy, uz = s[0] - r[0], s[1] - r[1], s[2] - r[2]
			def out(q): vx, vy, vz = q[0] - r[0], q[1] - r[1], q[2] - r[2]; return uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
			A, B = out(o), out(at)
			la, lb = math.sqrt(A[0] ** 2 + A[1] ** 2 + A[2] ** 2), math.sqrt(B[0] ** 2 + B[1] ** 2 + B[2] ** 2)
			if lb < 1e-10 or (la > 1e-9 and A[0] * B[0] + A[1] * B[1] + A[2] * B[2] < 0.35 * la * lb): return True
			m, n = (facing[c[(k + 1) % 3]], facing[c[(k + 2) % 3]]); X, Y, Z = way[0] + m[0] + n[0], way[1] + m[1] + n[1], way[2] + m[2] + n[2]
			if B[0] * X + B[1] * Y + B[2] * Z < UPRIGHT * lb * math.sqrt(X * X + Y * Y + Z * Z): return True
		return False
	while left > target and heap:
		cost, i, j, si, sj, at = heapq.heappop(heap)
		if stamp[i] != si or stamp[j] != sj or si < 0 or sj < 0: continue
		shared = round_[i] & round_[j]
		ring = lambda v: {w for f in round_[v] for w in faces[f]} - {v}
		if middle[i] or middle[j]: at = (0.0, at[1], at[2])
		way = [a + b for a, b in zip(facing[i], facing[j])]; size_ = math.sqrt(sum(a * a for a in way))
		if size_ < 1e-6: continue
		way = [a / size_ for a in way]
		if len(ring(i) & ring(j)) != len(shared) or turned(i, j, at, way) or turned(j, i, at, way): continue
		if held[i] and held[j] and len((held[i] & held[j])): continue
		# j goes into i.
		for f in shared:
			for v in faces[f]: round_[v].discard(f)
			faces[f] = None
		left -= len(shared)
		for f in round_[j]: faces[f] = [i if v == j else v for v in faces[f]]; round_[i].add(f)
		round_[j] = set()
		for v in held[j]:
			held[v].discard(j)
			if v != i: held[v].add(i); held[i].add(v)
		held[i].discard(j); held[j] = set()
		middle[i] = middle[i] or middle[j]
		where[i], facing[i] = list(at), way
		Q[i] = [x + y for x, y in zip(Q[i], Q[j])]; light[i] = (light[i] + light[j]) / 2
		stamp[j] = -1; stamp[i] += 1
		for v in ring(i): push(i, v)
	keep = [f for f, c in enumerate(faces) if c]
	t, parts = np.array([faces[f] for f in keep]), parts[keep]
	used, t = np.unique(t, return_inverse=True)
	say("reduced to", len(t))
	return np.array(where)[used], t.reshape(-1, 3), parts, np.array(facing)[used]


# ── The outline ──────────────────────────────────────────────────────────────
def round_about(points, triangles, cell=0.03):
	"""The left half of a plain closed skin, LINE outside everything: also over the wheels, and as far out at a corner as along a side."""
	import openvdb
	low = points.min(0) - LINE - 4 * cell
	low[0] = cell * round(low[0] / cell)  # the skin's points come between the cells: so none is just beside the middle
	where = np.round((spots(points, triangles, cell * 0.7) - low) / cell).astype(int)
	filled = np.zeros(np.ceil((points.max(0) + LINE + 4 * cell - low) / cell).astype(int) + 1, bool); filled[tuple(where.T)] = True
	depth = away(~flood(~filled), math.ceil(LINE / cell) + 3)
	grid = openvdb.FloatGrid(float(depth.max())); grid.copyFromArray(depth.astype(np.float32))
	p, t, q = grid.convertToPolygons(isovalue=LINE / cell)
	t = np.concatenate([np.asarray(t, int).reshape(-1, 3), q[:, [0, 1, 2]].astype(int), q[:, [0, 2, 3]].astype(int)]); p = p.astype(float) * cell + low
	if (np.einsum("ij,ij->i", p[t[:, 0]], np.cross(p[t[:, 1]], p[t[:, 2]])).sum()) < 0: t = t[:, ::-1]
	links = neighbours(len(p), t)
	for _ in range(6): p = p + 0.5 * (spread(p, links) - p); p = p - 0.53 * (spread(p, links) - p)
	p[np.abs(p[:, 0]) < 0.0005, 0] = 0.0005
	p, t, side = cut(p, t, np.stack([p[:, 0], -p[:, 0]], 1))
	t = t[side == 0]; used, t = np.unique(t, return_inverse=True); p, t = p[used], t.reshape(-1, 3)
	p[np.abs(p[:, 0]) < 1e-5, 0] = 0
	low_p, low_t, *_ = reduce(p, t, np.zeros(len(t), int), np.zeros(len(p)), smooth_normals(p, t), OUTLINE // 2)
	return np.concatenate([low_p, low_p * (-1, 1, 1)]), np.concatenate([low_t, low_t[:, ::-1] + len(low_p)])


# ── The number plates, wheels ────────────────────────────────────────────────
PLATE, TYRE, RIM, HUB = (SCREEN(h) for h in ("101113", "1f2124", "4c5157", "8397b8"))

def plate(middle, right, up, wide=0.36, high=0.13):
	"""A black plate with nothing on it: letters would be less than a pixel on the map, and this file is public."""
	points = np.array([np.array(middle) + np.array(right) * x * wide / 2 + np.array(up) * y * high / 2 for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
	return points, np.array([[0, 1, 2], [0, 2, 3]]), np.array([PLATE] * 4), np.tile(np.cross(right, up), (4, 1))

RADIUS, HALF_TYRE = 0.2915, 0.0975
def wheel():
	"""The left wheel, its middle at 0, its face to +x, y forward-back and z up as in the car: a tyre, and the Brava's five pairs of spokes."""
	points, triangles, colours, normals = [], [], [], []
	def corner(x, r, a, colour, n):
		points.append((x, r * math.sin(a), r * math.cos(a))); colours.append(colour)
		normals.append((n[0], n[1] * math.sin(a), n[1] * math.cos(a))); return len(points) - 1
	steps = 24
	turn = lambda k: 2 * math.pi * k / steps
	# The tyre from its inside shoulder over the tread to the rim: (x, radius), the way it faces, and how light.
	line = [(-HALF_TYRE, 0.262, (-0.75, 0.65), 0.6), (-HALF_TYRE + 0.02, RADIUS, (-0.2, 0.98), 0.9), (HALF_TYRE - 0.022, RADIUS, (0.25, 0.97), 1.15), (HALF_TYRE - 0.002, 0.272, (0.85, 0.53), 1.25), (HALF_TYRE + 0.004, 0.232, (1, 0), 0.95), (HALF_TYRE - 0.006, 0.217, (1, 0), 0.6)]
	rows = [[corner(x, r, turn(k), tuple(c * light for c in TYRE), n) for k in range(steps)] for x, r, n, light in line]
	for low, high in zip(rows, rows[1:]):
		for k in range(steps): a, b, c, d = low[k], low[(k + 1) % steps], high[(k + 1) % steps], high[k]; triangles.extend([[a, d, b], [b, d, c]])
	# The dark behind the spokes, and the bright edge of the rim.
	deep = [corner(HALF_TYRE - 0.03, 0.222, turn(k), SCREEN("0c0d0e"), (1, 0)) for k in range(steps)]
	hub = corner(HALF_TYRE - 0.03, 0, 0, SCREEN("0c0d0e"), (1, 0))
	for k in range(len(deep)): triangles.append([hub, deep[(k + 1) % len(deep)], deep[k]])
	outer = [corner(HALF_TYRE - 0.006, 0.219, turn(k), RIM, (1, 0)) for k in range(steps)]; inner = [corner(HALF_TYRE - 0.012, 0.194, turn(k), tuple(c * 0.75 for c in RIM), (1, 0)) for k in range(steps)]
	for k in range(steps): a, b, c, d = inner[k], inner[(k + 1) % steps], outer[(k + 1) % steps], outer[k]; triangles.extend([[a, d, b], [b, d, c]])
	for spoke in range(5):
		for side in (-1, 1):
			middle, x0, x1 = 2 * math.pi * spoke / 5, HALF_TYRE - 0.018, HALF_TYRE - 0.010
			at = lambda r, off, x, light: corner(x, math.hypot(r, off), middle + math.atan2(off, r), tuple(c * light for c in RIM), (1, 0))
			a, b, c, d = at(0.035, side * 0.004, x0, 0.8), at(0.035, side * 0.030, x0, 0.8), at(0.200, side * 0.050, x1, 1.1), at(0.200, side * 0.020, x1, 1.1)
			triangles.extend([[a, c, b], [a, d, c]] if side > 0 else [[a, b, c], [a, c, d]])
	cap = [corner(HALF_TYRE - 0.004, 0.058, turn(k), RIM, (1, 0)) for k in range(0, steps, 2)]; badge = [corner(HALF_TYRE - 0.002, 0.030, turn(k), HUB, (1, 0)) for k in range(0, steps, 3)]
	for fan, colour, x in ((cap, RIM, 0.004), (badge, HUB, 0.002)):
		m = corner(HALF_TYRE - x, 0, 0, colour, (1, 0))
		for k in range(len(fan)): triangles.append([m, fan[(k + 1) % len(fan)], fan[k]])
	# Its back, plain.
	back = [corner(-HALF_TYRE, 0.262, turn(k), SCREEN("0c0d0e"), (-1, 0)) for k in range(steps)]
	for k in range(1, steps - 1): triangles.append([back[0], back[k], back[k + 1]])
	p, t, c, n = np.array(points), np.array(triangles), np.array(colours), np.array(normals)
	# Round the right way: facing as its corners' normals say.
	face = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]]); wrong = np.einsum("ij,ij->i", face, n[t].mean(1)) < 0
	t[wrong] = t[wrong][:, ::-1]
	return p, t, c.clip(0, 1), n


# ── 4. The light ─────────────────────────────────────────────────────────────
WHEELS = {"FL": (0.723, -1.266), "FR": (-0.723, -1.266), "RL": (0.724, 1.274), "RR": (-0.724, 1.274)}
AXLE = 0.2875

def bake(p, n, solid):
	"""How light each point is: the open sky above it, some light back from the ground, and a wide soft sun straight above."""
	count = 96; k = np.arange(count) + 0.5
	z = 1 - 2 * k / count; turn = math.pi * (1 + 5 ** 0.5) * k
	ways = np.stack([np.cos(turn) * np.sqrt(1 - z * z), np.sin(turn) * np.sqrt(1 - z * z), z], 1)
	sky = np.where(ways[:, 2] > 0, 0.55 + 0.75 * ways[:, 2], 0.42)
	out = np.zeros(len(p))
	for i in range(len(p)):
		facing = ways @ n[i]; use = np.flatnonzero(facing > 0.02); start = p[i] + n[i] * 0.012
		got = sum(facing[w] * sky[w] for w in use if solid.ray_cast(Vector(start), Vector(ways[w]), 1.2)[0] is None)
		out[i] = got / facing[use].sum()
	return out / 1.05


# ── The file ─────────────────────────────────────────────────────────────────
def pack(meshes, nodes):
	"""A plain .glb: no packed geometry, so GLTFLoader needs nothing more."""
	blob, views, accessors, out = bytearray(), [], [], []
	def put(values, kind, component, target, **more):
		while len(blob) % 4: blob.append(0)
		views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": values.nbytes, "target": target, **({"byteStride": more.pop("stride")} if "stride" in more else {})})
		blob.extend(values.tobytes()); accessors.append({"bufferView": len(views) - 1, "componentType": component, "type": kind, **more}); return len(accessors) - 1
	for name, (p, t, *rest) in meshes.items():
		p = p.astype(np.float32); wide = len(p)
		attributes = {"POSITION": put(p, "VEC3", 5126, 34962, count=wide, min=p.min(0).tolist(), max=p.max(0).tolist())}
		indices = lambda: put(t.astype(np.uint16).ravel(), "SCALAR", 5123, 34963, count=t.size)
		if not rest: out.append({"name": name, "primitives": [{"attributes": attributes, "indices": indices(), "material": 0}]}); continue
		c, n, kind = rest
		colour = np.concatenate([np.round(c.clip(0, 1) * 255), np.full((wide, 1), 255)], 1).astype(np.uint8)
		kinds = np.zeros((wide, 4), np.uint8); kinds[:, 0] = kind
		attributes.update(NORMAL=put(n.astype(np.float32), "VEC3", 5126, 34962, count=wide), COLOR_0=put(colour, "VEC3", 5121, 34962, count=wide, normalized=True, stride=4),
			_KIND=put(kinds, "SCALAR", 5121, 34962, count=wide, stride=4))
		out.append({"name": name, "primitives": [{"attributes": attributes, "indices": indices(), "material": 0}]})
	while len(blob) % 4: blob.append(0)
	head = {"asset": {"version": "2.0", "generator": "tools/make-brava-puck.py"}, "extensionsUsed": ["KHR_materials_unlit"], "scene": 0, "scenes": [{"nodes": list(range(len(nodes)))}], "nodes": nodes, "meshes": out,
		"materials": [{"name": "Baked", "pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": 1}, "extensions": {"KHR_materials_unlit": {}}}],
		"buffers": [{"byteLength": len(blob)}], "bufferViews": views, "accessors": accessors}
	text = json.dumps(head, separators=(",", ":")).encode(); text += b" " * (-len(text) % 4)
	return struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(blob)) + struct.pack("<I4s", len(text), b"JSON") + text + struct.pack("<I4s", len(blob), b"BIN\0") + bytes(blob)


def main():
	kept = CACHE and os.path.join(CACHE, "skin.npz")
	if kept and os.path.exists(kept): p, t, points, triangles, labels = np.load(kept).values()
	else:
		p, t, points, triangles, labels = skin()
		if kept: np.savez(kept, p=p, t=t, points=points, triangles=triangles, labels=labels)
	share = part_of(p, t, points, triangles, labels)
	say("parts", np.bincount(share.argmax(1), minlength=len(PARTS)).tolist())
	# The left half only, cut exactly down the middle.
	p[np.abs(p[:, 0]) < 0.0005, 0] = 0.0005
	p, share, t, side = cut(p, t, np.stack([p[:, 0], -p[:, 0]], 1), share)
	t = t[side == 0]; used, t = np.unique(t, return_inverse=True); p, share, t = p[used], share[used], t.reshape(-1, 3)
	p[np.abs(p[:, 0]) < 1e-5, 0] = 0
	fine, fine_t, parts = cut(p, t, share)
	fine = unfold(comb(fine, fine_t, parts), fine_t)
	say("cut", len(fine_t))

	round_wheel = wheel()
	plates = [plate((0, 2.030, 0.443), (-1, 0, 0), (0, 0, 1)), plate((0, -2.137, 0.367), (1, 0, 0), (0, 0, 1))]
	spare = TRIANGLES - OUTLINE - 4 * len(round_wheel[1]) - sum(len(x[1]) for x in plates)
	normal, links = smooth_normals(fine, fine_t), neighbours(len(fine), fine_t)
	# Everything that takes light away: both halves, the wheels and the ground.
	solids = [(fine, fine_t, 0), (fine * (-1, 1, 1), fine_t[:, ::-1], 0)] + [(round_wheel[0] * (1 if x > 0 else -1, 1, 1) + (x, y, AXLE), round_wheel[1], 0) for x, y in WHEELS.values()]
	solids.append((*sheet((-9, -9, 0), (9, -9, 0), (9, 9, 0), (-9, 9, 0)), 0))
	line_p, line_t = round_about(*join(solids[:-1])[:2])
	solid_p, solid_t, _ = join(solids)
	light = bake(fine, normal, tree(solid_p, solid_t))
	for _ in range(12): light = 0.5 * light + 0.5 * spread(light, links)
	say("light", np.percentile(light, [0, 10, 50, 90, 100]).round(2).tolist())

	low, low_t, low_parts, facing = reduce(fine, fine_t, parts, light, normal, spare // 2)
	say("triangles", {k: int((low_parts == k).sum()) for k in PARTS})
	full = tree(fine, fine_t)
	n, lit = np.zeros_like(low), np.zeros(len(low))
	for i in range(len(low)):
		at, _, f, _ = full.find_nearest(low[i]); c = fine_t[f]; w = 1 / (np.linalg.norm(fine[c] - np.array(at), axis=1) + 1e-5)
		n[i] = (normal[c] * w[:, None]).sum(0); lit[i] = (light[c] * w).sum() / w.sum()
		# The nearest may be the other side of something thin.
		if n[i] @ facing[i] < 0.5 * np.linalg.norm(n[i]): n[i] = facing[i]
	n[low[:, 0] == 0, 0] = 0
	n /= np.linalg.norm(n, axis=1, keepdims=True).clip(1e-9)
	odd = np.unique(low_t[slant(low, low_t, n) < UPRIGHT / 2]); n[odd] = facing[odd]
	say("inside out:", int((slant(low, low_t, n) <= 0).sum()))

	# A point on a border is there once for each part it touches, with that part's colour.
	keys, corners = np.unique(np.stack([low_t.ravel(), np.repeat(low_parts, 3)], 1), axis=0, return_inverse=True)
	at, part = keys.T; tris = corners.reshape(-1, 3)
	colour = shade(low[at], n[at], lit[at], part)
	kind = np.array([KIND.get(k, 0) for k in range(len(PARTS))])[part]
	body = [(low[at], tris, colour, n[at], kind), (low[at] * (-1, 1, 1), tris[:, ::-1], colour, n[at] * (-1, 1, 1), kind)]
	# The middle is the same points for both halves.
	body += [(x[0], x[1], x[2], x[3], np.zeros(len(x[0]), int)) for x in plates]
	base, joined = 0, [[], [], [], [], []]
	for q in body:
		for k in range(5): joined[k].append(q[k] + base if k == 1 else q[k])
		base += len(q[0])
	bp, bt, bc, bn, bk = (np.concatenate(x) for x in joined)

	# From the car's metres to the map's units: front +Z, up +Y, in the middle, on the ground.
	centre = (bp[:, 1].min() + bp[:, 1].max()) / 2
	place = lambda v, move=0.0: np.stack([v[:, 0], v[:, 2], -(v[:, 1] - move)], 1)
	wp, wt, wc, wn = round_wheel
	nodes = [{"name": "Body", "mesh": 0}]
	ground = RADIUS
	for name, (x, y) in WHEELS.items():
		nodes.append({"name": f"Wheel_{name}", "mesh": 1, "translation": [round(v * UNITS, 4) for v in (x, ground, -(y - centre))], **({"rotation": [0, 1, 0, 0]} if x < 0 else {})})
	nodes.append({"name": "Outline", "mesh": 2})
	lift = ground - AXLE
	out = pack({"Body": (place(bp, centre) * UNITS + (0, lift * UNITS, 0), bt, bc, place(bn), bk), "Wheel": (place(wp) * UNITS, wt, wc, place(wn), np.zeros(len(wp), int)),
		"Outline": (place(line_p, centre) * UNITS + (0, lift * UNITS, 0), line_t)}, nodes)
	os.makedirs(os.path.dirname(OUT), exist_ok=True)
	with open(OUT, "wb") as file: file.write(out)
	size = np.ptp(bp, axis=0) * UNITS
	say(f"{OUT}: {len(bt)} + 4 x {len(wt)} + {len(line_t)} = {len(bt) + 4 * len(wt) + len(line_t)} triangles, {len(bp)} + {len(wp)} points, {len(out) / 1024:.0f} kB, {size[0]:.2f} wide, {size[1]:.2f} long, {size[2]:.2f} high")

def shade(p, n, light, part):
	colour = np.array([COLOUR[k] for k in range(len(PARTS))])[part]
	# Shade is a little blue: it is the sky that lights it.
	# White paint is let off some of it, or the sides look grey and it is another car.
	light = np.where(part == PAINT, 1 - 0.82 * (1 - light), light)
	# Seen from behind, as it mostly is, the far edge of the bonnet is white on a pale map. What leans forward is a little darker, for an edge there.
	ahead = ((-n[:, 1] - 0.3) / 0.5).clip(0, 1); light = np.where(part == PAINT, light * (1 - 0.24 * ahead * ahead * (3 - 2 * ahead)), light)
	return (colour * (1 - (1 - light[:, None]) * np.array([1.05, 1.0, 0.93]))).clip(0, 1)

if __name__ == "__main__": main()
