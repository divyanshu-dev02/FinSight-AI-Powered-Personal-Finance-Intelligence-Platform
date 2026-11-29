require 'yaml'

blueprint = YAML.safe_load(File.read('render.yaml'))
backend = blueprint.fetch('services').find { |service| service.fetch('name') == 'finsight-backend' }
filter = backend.fetch('buildFilter')
paths = filter.fetch('paths')
ignored_paths = filter.fetch('ignoredPaths', [])
builds_backend = lambda do |path|
  paths.any? { |pattern| File.fnmatch?(pattern, path) } &&
    ignored_paths.none? { |pattern| File.fnmatch?(pattern, path) }
end

%w[backend/Dockerfile backend/pom.xml backend/src/main/java/Application.java backend/src/main/resources/db/migration/V1__init.sql].each do |path|
  abort "Expected a backend deploy for #{path}" unless builds_backend.call(path)
end

%w[README.md frontend/src/main.tsx frontend/Dockerfile .github/workflows/frontend-ci.yml].each do |path|
  abort "Unexpected backend deploy for #{path}" if builds_backend.call(path)
end

puts 'Render backend build scope passed'
