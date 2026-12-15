/**
 * MapView component
 * Coordinates map interactions, visible layers, cursor state, and crosshair tooling.
 * @param {Object} map - OpenLayers map instance
 * @param {Object} layers - Active map layers keyed by layer name
 */

import { eventbus } from '@utils/eventbus.js';
import { ViiteEnumerations } from '@utils/ViiteEnumerations.js';
import { refreshRoadLayer } from '@view/map/layers/RoadLayer.js';

const mapState = {
    map: undefined
};

export function getCurrentLocation() {
    return mapState.map?.getView()?.getCenter();
}

export function getUserGeoLocation() {
    const view = mapState.map?.getView();
    const center = view?.getCenter();

    if (!center) return undefined;

    return {
        x: center[0],
        y: center[1],
        zoom: view.getZoom()
    };
}

export function moveMapToCoordinates({ lon, lat, zoom, animationDuration = 1500 }) {
    const view = mapState.map.getView();

    view.animate({
        center: [lon, lat],
        zoom,
        duration: animationDuration
    });
}

export function fitMapToCoordinates(coordinates) {
	mapState.map.getView().fit(new ol.geom.Polygon([coordinates]), mapState.map.getSize());
}

export function MapView(map) {
	mapState.map = map;
	const centerMarkerLayer = new ol.source.Vector({});
	const metaKeyCodes = ViiteEnumerations.MetaKeyCodes;

	const drawCenterMarker = function (position) {
		// Create a new Feature with the exact point in the center of the map
		const icon = new ol.Feature({
			geometry: new ol.geom.Point(position)
		});

		// Create the style of the icon of the 'Merkitse' Button
		const styleIcon = new ol.style.Style({
			image: new ol.style.Icon({
				src: 'images/center-marker.svg'
			})
		});

		//add Icon Style
		icon.setStyle(styleIcon);
		//clear the previous icon
		centerMarkerLayer.clear();
		//add icon to vector source
		centerMarkerLayer.addFeature(icon);
	};

	const vectorLayer = new ol.layer.Vector({
		source: centerMarkerLayer
	});
	vectorLayer.set('name', 'mapViewVectorLayer');

	const addCenterMarkerLayerToMap = function (mapMarker) {
		mapMarker.addLayer(vectorLayer);
	};

	const setDefaultCursor = function () {
		map.getViewport().style.cursor = 'default';
	};

	map.on('coordinates:marked', function (event) {
		if (event && event.position) {
			drawCenterMarker(event.position);
		}
	});

	map.on('moveend', function () {
		refreshRoadLayer();
		setDefaultCursor();
	});

	map.on('pointermove', function (event) {
		const pixel = map.getEventPixel(event.originalEvent);
		eventbus.trigger('map:mouseMoved', event, pixel);
	}, true);

	addCenterMarkerLayerToMap(map);

	// Initial cursor when the map user is not dragging the map
	map.getViewport().style.cursor = "initial";

	// When the map is moving (the user is dragging the map)
	// Only work's when the developer options in the browser aren't open
	map.on('pointerdrag', function (_evt) {
		map.getViewport().style.cursor = "move";
	});

	// When the map dragging stops the cursor value returns to the initial one
	map.on('pointerup', function (_evt) {
		setDefaultCursor();
	});

	$('body').on('keydown', function (evt) {
		if ((evt.ctrlKey || evt.metaKey))
			map.getViewport().style.cursor = "copy";
	});

	$('body').on('keyup', function (evt) {
		if (_.includes(metaKeyCodes, evt.which) && evt.originalEvent.key !== ViiteEnumerations.SelectKeyName) // ctrl key up
			setDefaultCursor();
	});

	setDefaultCursor();
}
