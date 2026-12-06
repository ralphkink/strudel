param location string

resource site 'Microsoft.Web/staticSites@2023-12-01' = {
  name: 'swa-strudel'
  location: location
  sku: {
    name: 'Free'
    tier: 'Free'
  }
  tags: {
    project: 'ralphkink/strudel'
  }
  properties: {
    allowConfigFileUpdates: true
  }
}

output host string = site.properties.defaultHostname
