// One persistent workspace; a pane loads the existing feature runtime once.
const params=new URL(location.href).searchParams;
if(['left','right'].includes(params.get('workspace-pane'))){
  await import('./app-runtime.js');
}else{
  const {initWorkspaceHost}=await import('./workspace/host.js');
  initWorkspaceHost();
}
