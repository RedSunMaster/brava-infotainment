import mapboxgl from "mapbox-gl";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import model from "../public/models/space_shuttle.glb";
import textureUrl from "../public/models/texture.jpg";
import { puckModelScale } from "../src/lib/cameraLookAhead";

export interface CarPosition { lng: number; lat: number; heading: number }

/** The car on the map: the same shuttle, size and orientation as the car screen draws (see src/hooks/usePuckPosition.ts). */
export function shuttleLayer(position: () => CarPosition | null): mapboxgl.CustomLayerInterface {
	const scene = new THREE.Scene(), camera = new THREE.Camera();
	let renderer: THREE.WebGLRenderer, map: mapboxgl.Map;
	return {
		id: "car-shuttle",
		type: "custom",
		renderingMode: "3d",
		onAdd(added, gl) {
			map = added;
			renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
			renderer.autoClear = false;
			renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
			const texture = new THREE.TextureLoader().load(textureUrl, () => map.triggerRepaint());
			texture.colorSpace = THREE.SRGBColorSpace;
			texture.flipY = false;
			new GLTFLoader().load(model, (gltf) => {
				gltf.scene.traverse((child) => { if (child instanceof THREE.Mesh) child.material = new THREE.MeshBasicMaterial({ map: texture }); });
				scene.add(gltf.scene);
				map.triggerRepaint();
			});
		},
		render(_gl, matrix) {
			const car = position();
			if (!car) return;
			const mercator = mapboxgl.MercatorCoordinate.fromLngLat(car, map.queryTerrainElevation([car.lng, car.lat]) ?? 0);
			const size = mercator.meterInMercatorCoordinateUnits() * puckModelScale(map.getZoom());
			const place = new THREE.Matrix4().makeTranslation(mercator.x, mercator.y, mercator.z ?? 0)
				.scale(new THREE.Vector3(size, -size, size))
				.multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))
				.multiply(new THREE.Matrix4().makeRotationY((-(car.heading + 180) * Math.PI) / 180));
			camera.projectionMatrix.fromArray(matrix).multiply(place);
			renderer.resetState();
			renderer.render(scene, camera);
		},
	};
}
