'use client';

import '@xyflow/react/style.css';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import {
  Background, Controls, MarkerType, MiniMap, ReactFlow, ReactFlowProvider, addEdge, useEdgesState, useNodesState, useReactFlow,
  type Connection, type Edge, type FinalConnectionState, type IsValidConnection,
} from '@xyflow/react';
import { CheckCircle2, LayoutGrid, TriangleAlert } from 'lucide-react';
import type { GraphError, GraphLike, GraphNodeLike } from '@/lib/automation/graph';
import { KIND_STYLES, canConnect, fromFlow, newNodeId, toFlow, type FlowEdge, type FlowNode, type NodeKind, type PaletteEntry } from '@/lib/automation/canvas';
import type { AutomationNode } from '@/models/automation';
import { layoutGraph } from '@/lib/automation/layout';
import { nodeTypes, type AutomationFlowNode, type NodeView } from './flow-nodes';
import { DND_TYPE, NodePalette } from './node-palette';

/** Everything that differs between Automation rules and graph sequences. */
export type FlowCatalog = {
  palette: PaletteEntry[];
  groups: readonly string[];
  startGroup: string;
  isStart: (type: string) => boolean;
  kindOf: (type: string) => NodeKind;
  view: (node: GraphNodeLike) => NodeView;
  defaultConfig: (type: string) => unknown;
  emptyHint: string;
  validMessage: string;
};

export type InspectorArgs = { node: GraphNodeLike; onChange: (config: unknown) => void; onDelete: () => void; onClose: () => void; onDuplicate: () => void };

type Props = {
  catalog: FlowCatalog;
  initialGraph: GraphLike;
  readOnly: boolean;
  validate: (graph: GraphLike) => { valid: boolean; errors: GraphError[] };
  /** Called with the current graph after every change (and once on mount). */
  onChange: (graph: GraphLike, edited: boolean) => void;
  renderInspector: (args: InspectorArgs) => ReactNode;
  /** Shown on the right when no step is selected (e.g. settings). */
  sidePanel?: ReactNode;
  onSelect?: (nodeId: string | null) => void;
  /** Change this number to clear the selection from outside. */
  clearSelection?: number;
  /** Below the md breakpoint, stack palette, canvas and panels instead of squeezing the canvas. */
  responsive?: boolean;
};

const edgeStyle = (edge: FlowEdge): Edge => ({
  ...edge, type: 'smoothstep', markerEnd: { type: MarkerType.ArrowClosed },
  style: edge.sourceHandle === 'yes' ? { stroke: '#10b981' } : edge.sourceHandle === 'no' ? { stroke: '#ef4444' } : undefined,
  labelStyle: { fontSize: 11, fontWeight: 600 },
});

function Canvas({ catalog, initialGraph, readOnly, validate, onChange, renderInspector, sidePanel, onSelect, clearSelection, responsive = false }: Props) {
  const initial = useMemo(() => toFlow(initialGraph), [initialGraph]);
  const [nodes, setNodes, onNodesChange] = useNodesState<AutomationFlowNode>(initial.nodes as AutomationFlowNode[]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initial.edges.map(edgeStyle));
  const [selected, setSelectedState] = useState<string | null>(null);
  const [hint, setHint] = useState('');
  const [edited, setEdited] = useState(0);
  const { screenToFlowPosition, fitView, getZoom, getNodes, setViewport } = useReactFlow();
  const paneRef = useRef<HTMLDivElement>(null);
  /**
   * Fits the whole flow when it stays legible; a tall flow would otherwise
   * shrink until its labels are unreadable, so then the top of the flow is
   * shown at a readable zoom and the rest is a scroll (or minimap click) away.
   */
  const readableFit = useCallback((duration = 0) => {
    void fitView({ padding: 0.25, maxZoom: 1, duration }).then(() => {
      if (getZoom() >= 0.7) return;
      const nodes = getNodes();
      const width = paneRef.current?.clientWidth ?? 0;
      if (!nodes.length || !width) return;
      const zoom = 0.8;
      const minY = Math.min(...nodes.map((n) => n.position.y));
      const top = nodes.filter((n) => n.position.y - minY < 60);
      const centreX = top.reduce((sum, n) => sum + n.position.x + (n.measured?.width ?? 220) / 2, 0) / top.length;
      void setViewport({ x: width / 2 - centreX * zoom, y: 32 - minY * zoom, zoom }, { duration });
    });
  }, [fitView, getZoom, getNodes, setViewport]);

  const setSelected = useCallback((id: string | null) => { setSelectedState(id); onSelect?.(id); }, [onSelect]);
  useEffect(() => { if (clearSelection) setSelectedState(null); }, [clearSelection]);

  const graph = useMemo(() => fromFlow(nodes as unknown as FlowNode[], edges as FlowEdge[]) as unknown as GraphLike, [nodes, edges]);
  // Only a new edit counts as a change; selection also rebuilds the graph object.
  const reported = useRef(0);
  useEffect(() => {
    const isEdit = edited !== reported.current;
    reported.current = edited;
    onChange(graph, isEdit);
  }, [graph, edited, onChange]);
  const touch = () => setEdited((n) => n + 1);

  const validation = useMemo(() => validate(graph), [graph, validate]);
  const errorsByNode = useMemo(() => new Map(validation.errors.filter((e) => e.nodeId).map((e) => [e.nodeId!, e.message])), [validation]);
  const viewNodes = useMemo(() => nodes.map((n) => ({
    ...n, data: { ...n.data, error: errorsByNode.get(n.id), view: catalog.view(n.data.node as unknown as GraphNodeLike) },
  })), [nodes, errorsByNode, catalog]);
  const selectedNode = (nodes.find((n) => n.id === selected)?.data.node ?? null) as unknown as GraphNodeLike | null;
  const hasStart = graph.nodes.some((n) => catalog.isStart(n.type));

  const addNode = useCallback((type: string, position?: { x: number; y: number }) => {
    if (readOnly) return;
    const lowest = nodes.reduce((y, n) => Math.max(y, n.position.y), -130);
    const node = { id: newNodeId(), type, position: position ?? { x: 260, y: lowest + 130 }, config: catalog.defaultConfig(type) } as unknown as AutomationNode;
    setNodes((ns) => [...ns, { id: node.id, type: 'automation', position: node.position, data: { node } }]);
    setSelected(node.id);
    touch();
  }, [nodes, readOnly, setNodes, catalog, setSelected]);

  const onDrop = useCallback((event: DragEvent) => {
    event.preventDefault();
    const type = event.dataTransfer.getData(DND_TYPE);
    if (!type) return;
    if (catalog.isStart(type) && hasStart) { setHint('A workflow has one start step. Delete the current one first.'); return; }
    addNode(type, screenToFlowPosition({ x: event.clientX - 115, y: event.clientY - 30 }));
  }, [addNode, hasStart, screenToFlowPosition, catalog]);

  const isValidConnection: IsValidConnection<Edge> = useCallback(
    (c) => canConnect(graph, { source: c.source, target: c.target, sourceHandle: c.sourceHandle }, catalog.isStart).ok, [graph, catalog]);
  const onConnect = useCallback((c: Connection) => {
    const branch = c.sourceHandle === 'yes' || c.sourceHandle === 'no' ? c.sourceHandle : null;
    setEdges((es) => addEdge(edgeStyle({ id: `e_${newNodeId()}`, source: c.source, target: c.target, sourceHandle: branch, ...(branch ? { label: branch === 'yes' ? 'Yes' : 'No' } : {}) }), es));
    setHint('');
    touch();
  }, [setEdges]);
  const onConnectEnd = useCallback((_: unknown, state: FinalConnectionState) => {
    if (state.isValid === false && state.fromNode && state.toNode)
      setHint(canConnect(graph, { source: state.fromNode.id, target: state.toNode.id, sourceHandle: state.fromHandle?.id }, catalog.isStart).reason ?? 'That connection is not allowed');
  }, [graph, catalog]);

  const updateConfig = (config: unknown) => {
    setNodes((ns) => ns.map((n) => (n.id === selected ? { ...n, data: { ...n.data, node: { ...n.data.node, config } as AutomationNode } } : n)));
    touch();
  };
  /** Copies the selected step (not its connections) just below it. Start steps are unique and cannot be copied. */
  const duplicateSelected = () => {
    const source = nodes.find((n) => n.id === selected);
    if (!source || readOnly || catalog.isStart(source.data.node.type)) return;
    const copy = { ...source.data.node, id: newNodeId(), position: { x: source.position.x + 40, y: source.position.y + 110 }, config: structuredClone(source.data.node.config) } as AutomationNode;
    setNodes((ns) => [...ns, { id: copy.id, type: 'automation', position: copy.position, data: { node: copy } }]);
    setSelected(copy.id);
    setHint('Step copied. Connect it where it belongs.');
    touch();
  };
  const tidy = () => {
    const positions = layoutGraph(graph, catalog.isStart);
    setNodes((ns) => ns.map((n) => (positions[n.id] ? { ...n, position: positions[n.id], data: { ...n.data, node: { ...n.data.node, position: positions[n.id] } as AutomationNode } } : n)));
    touch();
    requestAnimationFrame(() => readableFit(300));
  };
  const deleteSelected = () => {
    if (!selected) return;
    setNodes((ns) => ns.filter((n) => n.id !== selected));
    setEdges((es) => es.filter((e) => e.source !== selected && e.target !== selected));
    setSelected(null);
    touch();
  };

  return (
    <div className={responsive ? 'flex min-h-0 flex-1 flex-col md:flex-row' : 'flex min-h-0 flex-1'}>
      {!readOnly && <NodePalette responsive={responsive} onAdd={(t) => addNode(t)} hasTrigger={hasStart} entries={catalog.palette} groups={catalog.groups} startGroup={catalog.startGroup} kindFor={catalog.kindOf} />}
      <div ref={paneRef} className={`relative min-w-0 ${responsive ? 'h-[440px] flex-none md:h-auto md:flex-1' : 'flex-1'}`} onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }} onDrop={onDrop}>
        <ReactFlow
          nodes={viewNodes} edges={edges} nodeTypes={nodeTypes}
          onNodesChange={(c) => { onNodesChange(c); if (c.toArray().some((x) => x.type === 'remove' || (x.type === 'position' && x.dragging === false))) touch(); }}
          onEdgesChange={(c) => { onEdgesChange(c); if (c.getByType('remove').length) touch(); }}
          onConnect={onConnect} onConnectEnd={onConnectEnd} isValidConnection={isValidConnection}
          onNodeClick={(_, n) => setSelected(n.id)} onPaneClick={() => setSelected(null)}
          nodesDraggable={!readOnly} nodesConnectable={!readOnly} deleteKeyCode={readOnly ? null : ['Backspace', 'Delete']}
          onInit={() => requestAnimationFrame(() => readableFit())} minZoom={0.2} maxZoom={1.8} proOptions={{ hideAttribution: true }}
        >
          <Background gap={18} size={1} />
          <Controls showInteractive={!readOnly} />
          <MiniMap pannable zoomable nodeColor={(n) => KIND_STYLES[catalog.kindOf((n.data as AutomationFlowNode['data']).node.type)].dot} className={`!bg-white dark:!bg-[#111B2E] ${responsive ? 'max-md:!hidden' : ''}`} />
        </ReactFlow>
        {!readOnly && graph.nodes.length > 1 && (
          <button type="button" onClick={tidy} title="Arrange the steps top to bottom"
            className="absolute right-3 top-3 z-10 inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] font-medium text-slate-700 shadow-sm hover:bg-slate-50 dark:border-[#334155] dark:bg-[#111B2E] dark:text-slate-200 dark:hover:bg-slate-800">
            <LayoutGrid className="h-3.5 w-3.5" /> Tidy up
          </button>
        )}
        {hint && (
          <div role="status" className="absolute left-1/2 top-3 z-10 -translate-x-1/2 rounded-lg bg-slate-900 px-3 py-1.5 text-[12px] text-white shadow-lg dark:bg-slate-700">
            {hint} <button type="button" className="ml-2 underline" onClick={() => setHint('')}>Dismiss</button>
          </div>
        )}
        {graph.nodes.length <= 1 && !readOnly && (
          <div className="pointer-events-none absolute inset-x-0 bottom-16 text-center text-[13px] text-slate-500">{catalog.emptyHint}</div>
        )}
        <div className="absolute inset-x-3 bottom-3 z-10 max-h-40 overflow-y-auto rounded-lg border border-slate-200 bg-white/95 px-3 py-2 text-[12px] shadow dark:border-[#22304A] dark:bg-[#111B2E]/95">
          {validation.valid ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400"><CheckCircle2 className="h-4 w-4" /> {catalog.validMessage}</span>
          ) : (
            <>
              <div className="mb-1 inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400"><TriangleAlert className="h-4 w-4" /> {validation.errors.length} problem{validation.errors.length === 1 ? '' : 's'} to fix before activating</div>
              <ul className="space-y-0.5">
                {validation.errors.map((e, i) => (
                  <li key={i}>
                    {e.nodeId ? <button type="button" className="text-left text-slate-700 hover:underline dark:text-slate-300" onClick={() => setSelected(e.nodeId!)}>• {e.message}</button> : <span className="text-slate-700 dark:text-slate-300">• {e.message}</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
      {selectedNode
        ? renderInspector({ node: selectedNode, onChange: updateConfig, onDelete: deleteSelected, onDuplicate: duplicateSelected, onClose: () => setSelected(null) })
        : sidePanel}
    </div>
  );
}

/** React Flow canvas shared by the Automation builder and the conditional Sequence builder. */
export function FlowCanvas(props: Props) {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>;
}
