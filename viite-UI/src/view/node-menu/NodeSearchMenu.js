import { DataTable, NodeTableUtils } from './DataTable.js';
import { selectLayer } from '@model/ApplicationModel.js';
import { moveMapToCoordinates } from '@view/map/MapView.js';
import { zoomlevels } from '@utils/ZoomLevels.js';
import { button } from '@components/button/Button.js';
import { setNodeMenuState } from '@node-menu/NodeMenu.js';
import { getNavigation } from '@router.js';
import { getTemplates } from '@utils/BackendUtils.js';
import { renderRoadNumber } from '@node-menu/RoadNameTooltip.js';
import { showToast } from '@components/toast/Toast.js';

export function NodeSearchMenu(map, nodeCollection, selectedNodesAndJunctions) {
	const dataTable = new DataTable();
	const ROOT = '.node-search-root';
	let pendingSearchNodeNumber = null;
	let storedTemplates = { nodePoints: [], junctions: [] };
	let searchResults = [];

	function hasCompleteNodeData(node) {
		return Boolean(node) && _.isArray(node.nodePoints) && _.isArray(node.junctions);
	}

	function openSearchNodeWithMapData(searchNode) {
		const completeNode = nodeCollection.getNodeByNodeNumber(searchNode.nodeNumber);
		if (hasCompleteNodeData(completeNode)) {
			selectedNodesAndJunctions.openNode(completeNode);
			setNodeMenuState('editor', 'search');
			return;
		}
		pendingSearchNodeNumber = searchNode.nodeNumber;
		(async () => {
			await nodeCollection.fetchAndApplyNodesAndJunctions(zoomlevels.getViewZoom(map) + 1);
			if (pendingSearchNodeNumber !== searchNode.nodeNumber) return;

			const fetchedNode = nodeCollection.getNodeByNodeNumber(searchNode.nodeNumber);
			const nodeToOpen = hasCompleteNodeData(fetchedNode) ? fetchedNode : searchNode;
			selectedNodesAndJunctions.openNode(nodeToOpen);
			setNodeMenuState('editor', 'search');
		})();
	}

	function fetchAndRenderTemplates() {
		getTemplates((data) => {
			const nodePointTemplates = _.get(data, 'nodePointTemplates', []);
			const junctionTemplates = _.get(data, 'junctionTemplates', []);
			storedTemplates = { nodePoints: nodePointTemplates, junctions: junctionTemplates };
			nodeCollection.setUserTemplates(nodePointTemplates, junctionTemplates);
			setUntreatedTemplates(nodePointTemplates, junctionTemplates);
		});
	}

	function root() {
		return $(ROOT);
	}

	function setSearchResults(nodes) {
		searchResults = nodes;
		root().find('#node-search-results-content').html(!_.isEmpty(nodes) ? renderSearchResults(nodes) : '');
	}

	function clearSearchResults() {
		searchResults = [];
		root().find('#node-search-results-content').html('');
	}

	function setUntreatedTemplates(nodePointTemplates, junctionTemplates) {
		root().find('#untreated-nodes-junctions-content').html(renderUntreatedTemplates(nodePointTemplates, junctionTemplates));
	}

	function clearUntreatedTemplates() {
		root().find('#untreated-nodes-junctions-content').html('');
	}

	function getSearchData() {
		return _.pickBy({
			roadNumber: root().find('#tie').val(),
			minRoadPartNumber: root().find('#aosa').val() || undefined,
			maxRoadPartNumber: root().find('#losa').val() || undefined
		}, _.identity);
	}

	function resolveJunctionPointCoordinatesByRow(templateId, rowData) {
		const clickedTemplate = _.find(storedTemplates.junctions, function (junction) {
			return junction.id === templateId;
		});

		if (!clickedTemplate) { return null; }

		const matchingPoint = _.find(clickedTemplate.junctionPoints || [], function (jp) {
			return Number(jp.roadNumber) === Number(rowData.roadNumber) &&
        Number(jp.track) === Number(rowData.track) &&
        Number(jp.roadPartNumber) === Number(rowData.roadPartNumber) &&
        Number(jp.addrM) === Number(rowData.addrM);
		});

		if (matchingPoint && matchingPoint.coordinates) {
			return matchingPoint.coordinates;
		}

		return _.get(_.first(clickedTemplate.junctionPoints), 'coordinates', null);
	}

	// --- BUTTON LOGIC ---

	function handleSearch() {
		clearSearchResults();
		clearUntreatedTemplates();
		(async () => {
			try {
				const nodes = await nodeCollection.getNodesByRoadAttributes(getSearchData());
				if (!root().length) return;
				setSearchResults(nodes);
				$('#clear-node-search').prop('disabled', false);
				nodeCollection.fitMapToSearchResults(nodes);
        if( _.isEmpty(nodes) ) {
        showToast("Solmuja ei löytynyt", { type: 'info' });
        }
			} catch (error) {
        showToast('Haku epäonnistui');
				console.error('Search failed, error:', error, { type: 'error' });
			} 
		})();
	}

	function handleClear() {
		clearSearchResults();
		$('#clear-node-search').prop('disabled', true);
		fetchAndRenderTemplates();
	}

	// EVENT BINDING

	$(document).on('click', `${ROOT} .node-point-template-link`, function (event) {
		const templateId = Number(event.currentTarget.id);
		getNavigation().navigateToNodePointTemplate(templateId);
		nodeCollection.openNodePointTemplate({ id: templateId });
	});

  // Open junction template when clicking on a row in the junction template table
	$(document).on('click', `${ROOT} .junction-template-link`, function (event) {
		const templateId = Number(event.currentTarget.id);
		const $cells = $(event.currentTarget).find('td');
		const rowData = {
			roadNumber: $cells.filter('.junction-road-number').text(),
			track: $cells.filter('.junction-track').text(),
			roadPartNumber: $cells.filter('.junction-road-part-number').text(),
			addrM: $cells.filter('.junction-addr-m').text()
		};

		const coordinates = resolveJunctionPointCoordinatesByRow(templateId, rowData);
		getNavigation().navigateToJunctionTemplate(templateId);
		nodeCollection.openJunctionTemplate({
			id: templateId,
			coordinates: coordinates,
			rowData: rowData
		});
	});

	function renderControls() {
		return `
      <form id="node-search" class="node-search-grid form-dark">
        <div class="grid-column-center"><label class="label-centered">TIE</label></div>
        <div class="grid-column-center-2"><label class="label-centered">AOSA</label></div>
        <div class="grid-column-center-3"><label class="label-centered">LOSA</label></div>
        <div class="grid-column-button"></div>
        <div class="grid-column-input-1"><input type="number" class="form-control node-input" id="tie" maxlength="5"></div>
        <div class="grid-column-input-2"><input type="number" class="form-control node-input" id="aosa" maxlength="3"></div>
        <div class="grid-column-input-3"><input type="number" class="form-control node-input" id="losa" maxlength="3"></div>
        <div class="grid-column-button">
		      ${button({ id: 'node-search-btn', label: 'Hae solmut', onClick: handleSearch })}
        </div>
        <div class="grid-column-clear-button">
          ${button({ id: 'clear-node-search', label: 'Tyhjennä tulokset', onClick: handleClear, className: 'btn-secondary btn-clean-node-search', disabled: true })}
        </div>
      </form>
    `;
	}

  function handleSearchResultClick(event, id) {
      event.preventDefault();

      const node = searchResults[id];

      if (node) {
          moveMapToCoordinates({
              lon: node.coordinates.x,
              lat: node.coordinates.y,
              zoom: 12,
              animationDuration: 1500
          });

          openSearchNodeWithMapData(node);
      }
  }
  window.handleSearchResultClick = handleSearchResultClick;

  function renderSearchResults(nodes) {
    const config = buildSearchResults(nodes);

    const itemsHtml = _.map(config.items || [], (item) => `
      <div class="node-search-results-item">
        <div class="node-search-results-primary-row">
          <a
              id="${item.id}"
              class="node-link node-search-result-link"
              href="#node"
              onclick="handleSearchResultClick(event, '${item.id}')"
          >
              ${item.tieOsaEt}
          </a>
          ${item.name ? `<label class="node-search-results-value node-search-results-name">${item.name}</label>` : ''}
        </div>
        <div class="node-search-results-meta-row">
          <label class="node-search-results-label">Solmutyyppi:&nbsp;</label>
          <label class="node-search-results-value">${item.type}</label>
        </div>
        <div class="node-search-results-meta-row">
          <label class="node-search-results-label">Solmunumero:&nbsp;</label>
          <label class="node-search-results-value">${item.nodeNumber}</label>
        </div>
      </div>
    `).join('');

    return itemsHtml;
  }

	function renderUntreatedTemplates(nodePointTemplates, junctionTemplates) {
		const tables = [];

		const junctionGroups = NodeTableUtils.toEvkGroups(
			NodeTableUtils.junctionTemplateRows(junctionTemplates || []),
			(item) => ({
				id: item.id,
				className: 'junction-template-link node-template-clickable-row',
				cells: [
					{ content: renderRoadNumber(item.roadNumber, item.roadName), className: 'junction-road-number' },
					{ content: item.track, className: 'junction-track' },
					{ content: item.roadPartNumber, className: 'junction-road-part-number' },
					{ content: item.addrM, className: 'junction-addr-m' }
				]
			})
		);
		if (hasRowsInGroups(junctionGroups)) {
			tables.push(renderDataTable({
				title: 'Käsittelemättömät liittymäaihiot',
				headers: ['TIE', 'AJR', 'OSA', 'AET'],
				evkGroups: junctionGroups
			}));
		}

		const nodePointGroups = NodeTableUtils.toEvkGroups(
			NodeTableUtils.nodePointTemplateRows(nodePointTemplates || []),
			(item) => ({
				id: item.id,
				className: 'node-point-template-link node-template-clickable-row',
				cells: [renderRoadNumber(item.roadNumber, item.roadName), item.roadPartNumber, item.addrM]
			})
		);
		if (hasRowsInGroups(nodePointGroups)) {
			tables.push(renderDataTable({
				title: 'Käsittelemättömät solmukohta-aihiot',
				headers: ['TIE', 'OSA', 'AET'],
				evkGroups: nodePointGroups
			}));
		}

		return tables.join('');
	}

	function buildSearchResults(nodes) {
		const items = _.map(nodes || [], (node, index) => ({
			id: index,
			tieOsaEt: `${renderRoadNumber(node.roadNumber || '', node.roadName)}/${node.roadPartNumber || ''}/${_.isNil(node.addrMValue) ? 0 : node.addrMValue}`,
			name: node.name || '',
			type: node.type || '-',
			nodeNumber: node.nodeNumber || '-'
		}));
		return { title: 'Hakutulokset', addressHeader: 'TIE / OSA / ET', items };
	}

	function renderDataTable(props) {
		return dataTable.setProps(props).render();
	}

	function hasRowsInGroups(groups) {
		return _.some(groups, (group) => (group.rows || []).length > 0);
	}

	// Public API
	function render() {
		selectLayer('node');
		fetchAndRenderTemplates();
		return `
      <div class="node-search-root wrapper read-only">
        ${renderControls()}
        <div class="node-search-scroll-content">
          <div id="node-search-results-content"></div>
          <div id="untreated-nodes-junctions-content"></div>
        </div>
      </div>
    `;
	}

	return { render };
}