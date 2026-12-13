// Surface an existing MapTiler Planet feature without maintaining duplicate GeoJSON.
// Paint animation is deterministic; geometry slicing is not. For a source-to-end line draw,
// bake the selected feature to ordered GeoJSON first.

type VectorLayerType = 'fill' | 'line' | 'circle' | 'symbol';

export type MapTilerVectorElement = {
	id: string;
	sourceLayer: string;
	type: VectorLayerType;
	filter?: unknown[];
	minzoom?: number;
	maxzoom?: number;
	layout?: Record<string, unknown>;
	paint: Record<string, unknown>;
};

function assertMapMethods<Method extends string>(map: unknown, methods: readonly Method[]):
	asserts map is Record<Method, (...args: unknown[]) => unknown> {
	if (!map || typeof map !== 'object') throw new TypeError('Expected a MapTiler map instance');
	const candidate = map as Record<string, unknown>;
	if (!methods.every(method => typeof candidate[method] === 'function')) {
		throw new TypeError('Expected a MapTiler map instance');
	}
}

const SOURCE_ID = 'maptiler-planet';

export const addMapTilerVectorElement = (
	map: unknown,
	element: MapTilerVectorElement,
	beforeId?: string,
) => {
	assertMapMethods(map, ['getSource', 'addSource', 'getLayer', 'addLayer']);
	if (!map.getSource(SOURCE_ID)) {
		map.addSource(SOURCE_ID, {
			type: 'vector',
			url: 'https://api.maptiler.com/tiles/v3/tiles.json?key=YOUR_API_KEY',
		});
	}

	if (map.getLayer(element.id)) return;

	map.addLayer(
		{
			id: element.id,
			type: element.type,
			source: SOURCE_ID,
			'source-layer': element.sourceLayer,
			...(element.filter ? {filter: element.filter} : {}),
			...(element.minzoom === undefined ? {} : {minzoom: element.minzoom}),
			...(element.maxzoom === undefined ? {} : {maxzoom: element.maxzoom}),
			...(element.layout ? {layout: element.layout} : {}),
			paint: element.paint,
		},
		beforeId,
	);
};

export const setVectorElementPaint = (
	map: unknown,
	layerId: string,
	paint: Record<string, unknown>,
) => {
	assertMapMethods(map, ['setPaintProperty']);
	for (const [property, value] of Object.entries(paint)) {
		map.setPaintProperty(layerId, property, value);
	}
};
